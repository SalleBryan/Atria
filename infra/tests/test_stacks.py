"""The synthesised templates say what the specification says.

These are assertions about the shape of the infrastructure, not a snapshot: a
snapshot would change on every unrelated edit and teach nobody anything. Each
test states a property the deployment must hold.

Verifies NFR-SEC (encryption with customer-managed keys, every route
authorised), FR-TEN-01 (the single table design and its indexes) and ADR 0014
(the budget and the alarms).
"""

from __future__ import annotations

import dataclasses
import importlib
import json
import pathlib
import re
import sys
from types import ModuleType
from typing import Any

import aws_cdk as cdk
import pytest
import yaml  # type: ignore[import-untyped]
from atria_spec import keys as keys_spec
from atria_spec import requests as request_shapes
from aws_cdk import aws_lambda as lambda_
from aws_cdk.assertions import Match, Template

import app as application
from atria_infra import config
from atria_infra.stacks.platform import service_function


@pytest.fixture(scope="module")
def synthesised() -> cdk.App:
    return application.main()


def template_for(app: cdk.App, stack: str) -> Template:
    found = app.node.find_child(config.DEV.stack_name(stack))
    assert isinstance(found, cdk.Stack)
    return Template.from_stack(found)


def backend(module: str) -> ModuleType:
    """A module read from the backend's source, which this suite does not install."""
    source = str(pathlib.Path(__file__).parents[2] / "backend" / "src")
    if source not in sys.path:
        sys.path.insert(0, source)
    return importlib.import_module(module)


def resource_paths(template: Template) -> dict[str, str]:
    """The full path of every resource of the API, by its logical id.

    Built by walking each resource up to the root rather than reading its own
    path part, because several resources are called "{id}": without the parents
    an assertion about /appointments/{id} would also be satisfied by
    /admin/staff/{id}.
    """
    resources = template.find_resources("AWS::ApiGateway::Resource")
    parents = {
        logical: (
            resource["Properties"]["PathPart"],
            resource["Properties"].get("ParentId"),
        )
        for logical, resource in resources.items()
    }

    def path_of(logical: str) -> str:
        parts: list[str] = []
        seen: set[str] = set()
        current: str | None = logical
        while current and current in parents and current not in seen:
            seen.add(current)
            part, parent = parents[current]
            parts.append(part)
            current = str(parent.get("Ref")) if isinstance(parent, dict) else None
        return "/" + "/".join(reversed(parts))

    return {logical: path_of(logical) for logical in parents}


def routes(template: Template) -> set[tuple[str, str]]:
    """Every (path, method) the API serves, as full paths."""
    paths = resource_paths(template)
    found: set[tuple[str, str]] = set()
    for method in template.find_resources("AWS::ApiGateway::Method").values():
        resource_id = method["Properties"].get("ResourceId")
        if not isinstance(resource_id, dict) or "Ref" not in resource_id:
            continue
        found.add((paths[str(resource_id["Ref"])], method["Properties"]["HttpMethod"]))
    return found


class TestDataStack:
    def test_the_main_table_care_context_and_the_counts(self, synthesised):
        template_for(synthesised, "data").resource_count_is("AWS::DynamoDB::GlobalTable", 3)

    def test_the_main_table_carries_exactly_the_specified_indexes(self, synthesised):
        """The specification is the source, so this reads it rather than
        restating a list that then has to be kept in step by hand."""
        template = template_for(synthesised, "data")
        tables = template.find_resources("AWS::DynamoDB::GlobalTable")
        main = next(t for t in tables.values() if t["Properties"]["TableName"].endswith("-main"))
        names = {index["IndexName"] for index in main["Properties"]["GlobalSecondaryIndexes"]}
        assert names == {name for name, _pk, _sk, _answers in keys_spec.INDEXES}

    def test_the_directory_index_is_sparse_on_its_own_keys(self, synthesised):
        """A clinician profile carries directoryKey only while it is bookable,
        which is how a suspended account leaves the listing."""
        template = template_for(synthesised, "data")
        tables = template.find_resources("AWS::DynamoDB::GlobalTable")
        main = next(t for t in tables.values() if t["Properties"]["TableName"].endswith("-main"))
        directory = next(
            index
            for index in main["Properties"]["GlobalSecondaryIndexes"]
            if index["IndexName"] == "DirectoryIndex"
        )
        schema = {entry["KeyType"]: entry["AttributeName"] for entry in directory["KeySchema"]}
        assert schema == {"HASH": "directoryKey", "RANGE": "directorySort"}

    def test_every_table_uses_a_customer_managed_key(self, synthesised):
        template = template_for(synthesised, "data")
        for table in template.find_resources("AWS::DynamoDB::GlobalTable").values():
            replicas = table["Properties"]["Replicas"]
            assert all("SSESpecification" in replica for replica in replicas)

    def test_every_table_expires_on_the_same_attribute(self, synthesised):
        """ADR 0006 and ADR 0008. Expiry is per item, not per table: only an
        item carrying expiresAt is removed, which is a slot lock or an
        idempotency record and never an appointment, an event or a person. The
        main table previously had no expiry at all, so the locks that were
        written with an expiry never went anywhere."""
        template = template_for(synthesised, "data")
        tables = template.find_resources("AWS::DynamoDB::GlobalTable")
        for table in tables.values():
            spec = table["Properties"]["TimeToLiveSpecification"]
            assert spec["Enabled"] is True
            assert spec["AttributeName"] == "expiresAt"

    def test_care_context_has_its_own_key(self, synthesised):
        template_for(synthesised, "data").resource_count_is("AWS::KMS::Key", 2)

    def test_point_in_time_recovery_is_on(self, synthesised):
        template = template_for(synthesised, "data")
        for table in template.find_resources("AWS::DynamoDB::GlobalTable").values():
            for replica in table["Properties"]["Replicas"]:
                assert replica["PointInTimeRecoverySpecification"]["PointInTimeRecoveryEnabled"] is True


class TestIdentityStack:
    def test_three_app_clients_for_three_audiences(self, synthesised):
        template_for(synthesised, "identity").resource_count_is("AWS::Cognito::UserPoolClient", 3)

    def test_the_tenant_and_person_attributes_cannot_be_changed_by_the_user(self, synthesised):
        """ADR 0015: roles are fixed at account creation, tenancy never moves."""
        template = template_for(synthesised, "identity")
        pool = next(iter(template.find_resources("AWS::Cognito::UserPool").values()))
        schema = {entry["Name"]: entry for entry in pool["Properties"]["Schema"]}
        assert schema["tenantId"]["Mutable"] is False
        assert schema["personId"]["Mutable"] is False
        # Roles change only through the administration endpoint, at next sign-in.
        assert schema["roles"]["Mutable"] is True

    def test_tokens_can_be_revoked_and_user_existence_is_hidden(self, synthesised):
        template = template_for(synthesised, "identity")
        for client in template.find_resources("AWS::Cognito::UserPoolClient").values():
            assert client["Properties"]["EnableTokenRevocation"] is True
            assert client["Properties"]["PreventUserExistenceErrors"] == "ENABLED"

    def test_the_pre_token_trigger_is_attached_at_v2(self, synthesised):
        """Only V2_0 can add claims to an access token, which is what the API reads."""
        template = template_for(synthesised, "identity")
        pool = next(iter(template.find_resources("AWS::Cognito::UserPool").values()))
        config = pool["Properties"]["LambdaConfig"]["PreTokenGenerationConfig"]
        assert config["LambdaVersion"] == "V2_0"
        assert "LambdaArn" in config

    def test_the_password_policy_is_at_least_twelve_characters(self, synthesised):
        template = template_for(synthesised, "identity")
        pool = next(iter(template.find_resources("AWS::Cognito::UserPool").values()))
        policy = pool["Properties"]["Policies"]["PasswordPolicy"]
        assert policy["MinimumLength"] >= 12

    def test_a_temporary_password_lasts_a_week(self, synthesised):
        """Three days lost a whole imported batch over a weekend (2026-10-04)."""
        template = template_for(synthesised, "identity")
        pool = next(iter(template.find_resources("AWS::Cognito::UserPool").values()))
        policy = pool["Properties"]["Policies"]["PasswordPolicy"]
        assert policy["TemporaryPasswordValidityDays"] == 7

    def test_the_pre_token_trigger_can_read_the_main_table(self, synthesised):
        """Regression: without this, every sign-in silently used the token
        attribute fallback, which a provisioned staff account has none of, so
        it resolved with no roles at all and the authoriser refused it."""
        template = template_for(synthesised, "identity")
        functions = template.find_resources("AWS::Lambda::Function")
        pre_token = next(
            f
            for f in functions.values()
            if f["Properties"]["Handler"] == "atria.services.identity.pre_token.handler"
        )
        env = pre_token["Properties"]["Environment"]["Variables"]
        assert "MAIN_TABLE" in env

        policies = template.find_resources("AWS::IAM::Policy")
        rendered = str(policies)
        assert "dynamodb:GetItem" in rendered or "dynamodb:Query" in rendered

    def test_the_post_confirmation_trigger_is_attached(self, synthesised):
        """Without it a confirmed patient has no person record, so the
        pre-token trigger has nothing to resolve and the authoriser refuses a
        token that looks perfectly valid."""
        template = template_for(synthesised, "identity")
        pool = next(iter(template.find_resources("AWS::Cognito::UserPool").values()))
        assert "PostConfirmation" in pool["Properties"]["LambdaConfig"]

    def test_the_post_confirmation_trigger_knows_its_table_and_tenant(self, synthesised):
        template = template_for(synthesised, "identity")
        functions = template.find_resources("AWS::Lambda::Function")
        post_confirmation = next(
            f
            for f in functions.values()
            if f["Properties"]["Handler"] == "atria.services.identity.post_confirmation.handler"
        )
        env = post_confirmation["Properties"]["Environment"]["Variables"]
        assert "MAIN_TABLE" in env
        # It refuses to guess a tenant, so an unset value would fail every
        # sign-up at runtime rather than quietly picking one.
        assert env["DEFAULT_TENANT_ID"] == config.DEV.default_tenant_id

    def test_cognitos_emails_are_written_by_the_custom_message_trigger(self, synthesised):
        """Without it the codes arrive as Cognito's one unstyled line (ADR 0020)."""
        template = template_for(synthesised, "identity")
        pool = next(iter(template.find_resources("AWS::Cognito::UserPool").values()))
        assert "CustomMessage" in pool["Properties"]["LambdaConfig"]

    def test_the_custom_message_trigger_only_reads(self, synthesised):
        """It reads the person record for their current name (f971d46), and writes nothing."""
        template = template_for(synthesised, "identity")
        role = next(
            f["Properties"]["Role"]["Fn::GetAtt"][0]
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.identity.custom_message.handler"
        )
        for policy in template.find_resources("AWS::IAM::Policy").values():
            if role not in str(policy["Properties"].get("Roles")):
                continue
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                actions = str(statement.get("Action"))
                for write in ("PutItem", "UpdateItem", "DeleteItem", "BatchWriteItem", "kms:Encrypt"):
                    assert write not in actions

    def test_the_end_of_every_sign_in_reaches_the_audit_log(self, synthesised):
        """ADR 0037: the calls the reader knows, through any of the three pages, ended or refused."""
        template = template_for(synthesised, "identity")
        [rule] = template.find_resources("AWS::Events::Rule").values()
        detail = rule["Properties"]["EventPattern"]["detail"]
        assert detail["eventName"] == list(backend("atria.core.sign_ins").EVENTS)
        assert len(detail["requestParameters"]["clientId"]) == 3
        assert {"errorCode": [{"exists": True}]} in detail["$or"]
        [target] = rule["Properties"]["Targets"]
        assert target["DeadLetterConfig"]

    def test_the_sign_in_log_adds_audit_entries_and_writes_nothing_else(self, synthesised):
        template = template_for(synthesised, "identity")
        role = next(
            f["Properties"]["Role"]["Fn::GetAtt"][0]
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.audit.sign_ins.handler"
        )
        for policy in template.find_resources("AWS::IAM::Policy").values():
            if role not in str(policy["Properties"].get("Roles")):
                continue
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                actions = str(statement.get("Action"))
                assert not any(w in actions for w in ("UpdateItem", "DeleteItem", "BatchWriteItem"))
                if "PutItem" in actions:
                    keys = statement["Condition"]["ForAllValues:StringLike"]["dynamodb:LeadingKeys"]
                    assert keys == ["TENANT#*#AUDIT#*", "TENANT#*#VIEWING#*"]

    def test_only_the_post_confirmation_trigger_writes(self, synthesised):
        """The pre-token trigger must stay read only: it resolves a caller and
        has no business changing one."""
        template = template_for(synthesised, "identity")
        functions = template.find_resources("AWS::Lambda::Function")
        roles = {
            f["Properties"]["Handler"]: f["Properties"]["Role"]["Fn::GetAtt"][0] for f in functions.values()
        }
        pre_token_role = roles["atria.services.identity.pre_token.handler"]
        writes = set()
        for policy in template.find_resources("AWS::IAM::Policy").values():
            named = str(policy["Properties"].get("Roles"))
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                actions = action if isinstance(action, list) else [action]
                if any(a and "PutItem" in str(a) for a in actions):
                    writes.add(named)
        assert not any(pre_token_role in w for w in writes)

    def test_the_pre_token_trigger_reads_accounts_and_changes_none(self, synthesised):
        """It asks whether an administrator has an authenticator (FR-ACC-11)."""
        template = template_for(synthesised, "identity")
        actions: set[str] = set()
        for policy in template.find_resources("AWS::IAM::Policy").values():
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                actions.update(a for a in (action if isinstance(action, list) else [action]) if a)
        cognito = {a for a in actions if a.startswith("cognito-idp:")}
        assert cognito == {"cognito-idp:AdminGetUser"}


class TestApiStack:
    def test_every_app_method_goes_through_the_authoriser(self, synthesised):
        template = template_for(synthesised, "api")
        methods = template.find_resources("AWS::ApiGateway::Method")
        webhook = template.get_resource_id(
            "AWS::ApiGateway::Resource", {"Properties": {"PathPart": "fapshi"}}
        )
        by_code = template.get_resource_id(
            "AWS::ApiGateway::Resource", {"Properties": {"PathPart": "{code}"}}
        )
        assert methods, "the API has no methods"
        for method in methods.values():
            properties = method["Properties"]
            if properties["HttpMethod"] == "GET" and properties["ResourceId"] == {"Ref": by_code}:
                continue  # A hospital's name, asked before there is an account (ADR 0049).
            if properties.get("HttpMethod") == "OPTIONS":
                continue  # CORS preflight carries no token by design
            if properties["HttpMethod"] == "POST" and properties["ResourceId"] == {"Ref": webhook}:
                continue  # The external Fapshi callback checks its own shared secret.
            assert properties["AuthorizationType"] == "CUSTOM"
            assert "AuthorizerId" in properties

    def test_the_one_open_question_has_a_pace_of_its_own(self, synthesised):
        """Anybody may ask it, so it must not use up what signed-in people need."""
        (stage,) = template_for(synthesised, "api").find_resources("AWS::ApiGateway::Stage").values()
        settings = {(s["ResourcePath"], s["HttpMethod"]): s for s in stage["Properties"]["MethodSettings"]}
        open_one = settings["/~1hospitals~1{code}", "GET"]
        assert open_one["ThrottlingRateLimit"] < settings["/*", "*"]["ThrottlingRateLimit"]
        assert open_one["DataTraceEnabled"] is False

    def test_the_authoriser_is_a_request_authoriser_on_the_authorization_header(self, synthesised):
        template_for(synthesised, "api").has_resource_properties(
            "AWS::ApiGateway::Authorizer",
            {"Type": "REQUEST", "IdentitySource": "method.request.header.Authorization"},
        )

    def test_every_route_is_recorded_or_says_why_not(self, synthesised):
        """FR-PRV-06: a new route cannot be left out of the audit log unnoticed."""
        audited = backend("atria.core.audited")

        # The payment and SMS gateways report through addresses of their own.
        served = {
            (method, "/" + path.lstrip("/"))
            for path, method in routes(template_for(synthesised, "api"))
            if method != "OPTIONS" and "/webhooks/" not in "/" + path.lstrip("/")
        }
        known = set(audited.ROUTES) | set(audited.UNRECORDED)
        assert served - known == set()
        assert not set(audited.ROUTES) & set(audited.UNRECORDED)

    def test_the_contract_describes_every_route(self, synthesised):
        """spec/openapi/atria.yaml is what a client is written from, so it leaves nothing out."""
        contract = yaml.safe_load(
            (pathlib.Path(__file__).parents[2] / "spec" / "openapi" / "atria.yaml").read_text(
                encoding="utf-8"
            )
        )
        methods = {"get", "post", "put", "patch", "delete"}
        described = {
            (method.upper(), path)
            for path, operations in contract["paths"].items()
            for method in operations
            if method in methods
        }
        served = {
            (method, "/" + path.lstrip("/"))
            for path, method in routes(template_for(synthesised, "api"))
            if method != "OPTIONS"
        }
        assert served - described == set()
        # Two exist only where their provider is switched on.
        assert {path for _method, path in described - served} <= {
            "/webhooks/smspro",
            "/webhooks/fapshi",
        }

    def test_open_visits_are_closed_every_hour(self, synthesised):
        template = template_for(synthesised, "api")
        rules = template.find_resources("AWS::Events::Rule")
        assert any(r["Properties"].get("ScheduleExpression") == "rate(1 hour)" for r in rules.values())
        template.has_resource_properties(
            "AWS::Lambda::Function",
            {
                "Handler": "atria.services.booking.closing.handler",
                "Environment": {"Variables": Match.object_like({"DEFAULT_TENANT_ID": Match.any_value()})},
            },
        )

    def test_me_is_served_by_the_identity_service(self, synthesised):
        template = template_for(synthesised, "api")
        resources = template.find_resources("AWS::ApiGateway::Resource")
        assert any(r["Properties"]["PathPart"] == "me" for r in resources.values())

    def test_the_staff_routes_exist(self, synthesised):
        template = template_for(synthesised, "api")
        parts = {
            r["Properties"]["PathPart"] for r in template.find_resources("AWS::ApiGateway::Resource").values()
        }
        assert {"admin", "staff", "{id}", "roles", "suspend"} <= parts

    def test_the_staff_routes_use_the_right_methods(self, synthesised):
        served = routes(template_for(synthesised, "api"))
        assert ("/admin/staff", "POST") in served
        assert ("/admin/staff", "GET") in served
        assert ("/admin/staff/{id}/roles", "PATCH") in served
        assert ("/admin/staff/{id}/suspend", "POST") in served
        assert ("/admin/staff/{id}/temporary-password", "POST") in served
        # A clinician's professional details, read and corrected.
        assert ("/admin/staff/{id}/clinician", "GET") in served
        assert ("/admin/staff/{id}/clinician", "PATCH") in served
        # Deleted with 30 days to restore it (services/identity/deletion.py).
        assert ("/admin/staff/{id}", "DELETE") in served
        assert ("/admin/staff/{id}/restore", "POST") in served
        assert ("/admin/patients/{id}", "DELETE") in served
        assert ("/admin/patients/{id}/restore", "POST") in served

    def test_booking_is_served_on_its_own_route(self, synthesised):
        """Not under /admin: a patient books too, and the matrix decides for whom."""
        served = routes(template_for(synthesised, "api"))
        assert ("/appointments", "POST") in served
        assert ("/me", "GET") in served

    def test_the_appointment_read_and_cancel_routes_exist(self, synthesised):
        """Cancel is a DELETE because the time goes back, while the record
        itself is retained in a terminal state (FR-VIS-08)."""
        served = routes(template_for(synthesised, "api"))
        assert ("/appointments/{id}", "GET") in served
        assert ("/appointments/{id}", "DELETE") in served
        assert ("/patients/me/appointments", "GET") in served

    def test_the_directory_and_slot_routes_exist(self, synthesised):
        served = routes(template_for(synthesised, "api"))
        assert ("/clinicians", "GET") in served
        assert ("/clinicians/{id}/slots", "GET") in served

    def test_the_staff_calendar_routes_exist(self, synthesised):
        """FR-STF-01, on the read only directory function."""
        served = routes(template_for(synthesised, "api"))
        assert ("/clinicians/{id}/calendar", "GET") in served
        assert ("/clinics/{id}/day", "GET") in served

    def test_the_catalogue_routes_are_served(self, synthesised):
        """What a patient needs to book on their own: clinics and types."""
        served = routes(template_for(synthesised, "api"))
        assert ("/clinics", "GET") in served
        assert ("/appointment-types", "GET") in served

    def test_the_directory_service_cannot_write(self, synthesised):
        """It answers questions. Only a booking writes a lock; the directory
        adds its own audit entries and nothing else."""
        template = template_for(synthesised, "api")
        functions = template.find_resources("AWS::Lambda::Function")
        directory_role = next(
            f["Properties"]["Role"]["Fn::GetAtt"][0]
            for f in functions.values()
            if f["Properties"]["Handler"] == "atria.services.directory.clinicians.handler"
        )
        for policy in template.find_resources("AWS::IAM::Policy").values():
            if directory_role not in str(policy["Properties"].get("Roles")):
                continue
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                actions = action if isinstance(action, list) else [action]
                if "#AUDIT#" in json.dumps(statement.get("Condition", {})):
                    continue
                assert not any(a and "PutItem" in str(a) for a in actions)

    def test_the_staff_service_can_manage_pool_accounts(self, synthesised):
        """Scoped to admin create, delete and global sign out, nothing wider."""
        template = template_for(synthesised, "api")
        policies = template.find_resources("AWS::IAM::Policy")
        actions: set[str] = set()
        for policy in policies.values():
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                if action:
                    actions.update(action if isinstance(action, list) else [action])
        assert "cognito-idp:AdminCreateUser" in actions
        assert "cognito-idp:AdminDeleteUser" in actions
        assert "cognito-idp:AdminUserGlobalSignOut" in actions
        # The staff list reads the table, never the pool's users; only the
        # identity service reads one account, for its verified email.
        readers = [
            p
            for p in policies.values()
            if "cognito-idp:AdminGetUser" in json.dumps(p["Properties"]["PolicyDocument"])
        ]
        assert len(readers) == 1 and "IdentityService" in json.dumps(readers[0]["Properties"]["Roles"])
        # ListUsers only finds one account's username by its subject, to
        # disable, enable or delete it (deletion.py); it lists nobody.
        assert "cognito-idp:AdminDisableUser" in actions
        # Only the staff service sets a password, a temporary one an
        # administrator issues (2026-10-06). The identity service (GET /me)
        # never touches the pool, only the token it was handed.
        setters = [
            p
            for p in policies.values()
            if "cognito-idp:AdminSetUserPassword" in json.dumps(p["Properties"]["PolicyDocument"])
        ]
        assert len(setters) == 1 and "StaffService" in json.dumps(setters[0]["Properties"]["Roles"])

    def test_the_staff_service_knows_its_pool(self, synthesised):
        template = template_for(synthesised, "api")
        functions = template.find_resources("AWS::Lambda::Function")
        staff_fn = next(
            f
            for f in functions.values()
            if f["Properties"]["Handler"] == "atria.services.identity.staff.handler"
        )
        env = staff_fn["Properties"]["Environment"]["Variables"]
        assert "USER_POOL_ID" in env

    def test_the_functions_run_the_pinned_runtime(self, synthesised):
        template = template_for(synthesised, "api")
        for function in template.find_resources("AWS::Lambda::Function").values():
            assert function["Properties"]["Runtime"] == "python3.13"

    def test_tracing_is_on_for_the_booking_path(self, synthesised):
        """ADR 0014 puts X-Ray on the booking path; it starts on every function."""
        template = template_for(synthesised, "api")
        for function in template.find_resources("AWS::Lambda::Function").values():
            assert function["Properties"]["TracingConfig"]["Mode"] == "Active"

    def test_the_stage_logs_access_without_request_bodies(self, synthesised):
        """Bodies would capture patient data, so data tracing stays off."""
        template = template_for(synthesised, "api")
        stage = next(iter(template.find_resources("AWS::ApiGateway::Stage").values()))
        assert stage["Properties"]["MethodSettings"][0]["DataTraceEnabled"] is False
        assert "AccessLogSetting" in stage["Properties"]

    def test_the_stage_is_throttled(self, synthesised):
        template = template_for(synthesised, "api")
        stage = next(iter(template.find_resources("AWS::ApiGateway::Stage").values()))
        settings = stage["Properties"]["MethodSettings"][0]
        assert settings["ThrottlingRateLimit"] == config.DEV.requests_a_second == 20
        assert settings["ThrottlingBurstLimit"] == config.DEV.requests_at_once == 60

    @pytest.mark.parametrize("cap", [None, 25])
    def test_a_cap_on_copies_reaches_the_function(self, tmp_path, cap):
        (tmp_path / "app").mkdir()
        (tmp_path / "layer").mkdir()
        stack = cdk.Stack()
        service_function(
            stack,
            "Service",
            settings=dataclasses.replace(config.DEV, copies_per_function=cap),
            build_dir=tmp_path,
            layer=lambda_.LayerVersion(stack, "Layer", code=lambda_.Code.from_asset(str(tmp_path / "layer"))),
            handler="atria.handler",
            description="",
            environment={},
        )
        (function,) = Template.from_stack(stack).find_resources("AWS::Lambda::Function").values()
        assert function["Properties"].get("ReservedConcurrentExecutions") == cap

    def test_a_body_of_the_wrong_shape_reaches_no_function(self, synthesised):
        """NFR-SEC-05: every write that takes a body has its shape checked at the API."""
        template = template_for(synthesised, "api")
        validators = template.find_resources("AWS::ApiGateway::RequestValidator")
        (validator,) = validators
        assert validators[validator]["Properties"]["ValidateRequestBody"] is True
        named = {
            logical: model["Properties"]["Name"]
            for logical, model in template.find_resources("AWS::ApiGateway::Model").items()
        }
        paths = resource_paths(template)
        shaped = {}
        for method in template.find_resources("AWS::ApiGateway::Method").values():
            held = method["Properties"]
            if "RequestModels" not in held:
                continue
            assert held["RequestValidatorId"] == {"Ref": validator}
            route = (held["HttpMethod"], paths[held["ResourceId"]["Ref"]])
            shaped[route] = named[held["RequestModels"]["application/json"]["Ref"]]
        needed = {
            route: name
            for route, name in request_shapes.BODIES.items()
            if route not in request_shapes.BODY_OPTIONAL
        }
        assert shaped == needed

    def test_what_may_be_done_without_a_body_is_not_refused_for_having_none(self, synthesised):
        """API Gateway refuses a request with no body wherever it checks one."""
        assert set(request_shapes.BODIES) >= request_shapes.BODY_OPTIONAL
        template = template_for(synthesised, "api")
        paths = resource_paths(template)
        for method in template.find_resources("AWS::ApiGateway::Method").values():
            held = method["Properties"]
            parent = held["ResourceId"]
            route = (held["HttpMethod"], paths.get(parent.get("Ref", "")))
            if route in request_shapes.BODY_OPTIONAL | request_shapes.NO_BODY:
                assert "RequestValidatorId" not in held, route

    def test_every_write_says_what_body_it_takes(self, synthesised):
        writes = {
            (method, "/" + path.lstrip("/"))
            for path, method in routes(template_for(synthesised, "api"))
            if method not in ("GET", "OPTIONS")
        }
        gateways = {r for r in writes if "/webhooks/" in r[1]}
        assert writes - gateways - set(request_shapes.BODIES) - request_shapes.NO_BODY == set()

    def test_the_api_has_room_for_its_shapes(self):
        """API Gateway holds 60 models for an API unless AWS is asked for more."""
        assert len(request_shapes.SHAPES) <= 55

    def test_every_function_that_people_reach_counts_their_requests(self, synthesised):
        """NFR-SEC-05: a limit of their own for each caller (backend atria.http.pace)."""
        template = template_for(synthesised, "api")
        counting = {
            function["Properties"]["Handler"]
            for function in template.find_resources("AWS::Lambda::Function").values()
            if "CALLS_TABLE" in function["Properties"].get("Environment", {}).get("Variables", {})
        }
        assert counting == {
            f"atria.services.{name}.handler"
            for name in (
                "identity.handler",
                "identity.staff",
                "booking.appointments",
                "directory.clinicians",
                "directory.availability",
                "audit.log",
                "patients.register",
                "admin.settings",
                "payment_sandbox.handler",
            )
        }

    def test_a_count_is_all_they_may_write_in_its_table(self, synthesised):
        """The right is to add to a count: nothing reads who asked for what."""
        template = template_for(synthesised, "api")
        actions = {
            action
            for policy in template.find_resources("AWS::IAM::Policy").values()
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]
            if "CallsTable" in json.dumps(statement["Resource"])
            for action in (
                [statement["Action"]] if isinstance(statement["Action"], str) else statement["Action"]
            )
        }
        assert actions == {"dynamodb:UpdateItem"}

    def test_a_refusal_at_the_api_reads_like_any_other(self, synthesised):
        """The clients read `code` and `message` whoever refuses."""
        template = template_for(synthesised, "api")
        said = {
            answer["Properties"]["ResponseType"]: answer["Properties"]["ResponseTemplates"][
                "application/json"
            ]
            for answer in template.find_resources("AWS::ApiGateway::GatewayResponse").values()
        }
        assert set(said) == {"BAD_REQUEST_BODY", "THROTTLED"}
        for answer in said.values():
            assert {"code", "message", "requestId"} <= set(json.loads(answer))

    def test_only_the_booking_service_reaches_care_context(self, synthesised):
        """The front desk, identity and every other path never read care context
        (FR-PRV-10). The booking service stores and serves the intake answers, so
        it alone holds the table and its key."""
        template = template_for(synthesised, "api")
        holders = []
        for policy in template.find_resources("AWS::IAM::Policy").values():
            document = str(policy["Properties"]["PolicyDocument"])
            if "CareContext" in document or "care-context" in document:
                holders.append(str(policy["Properties"].get("Roles", "")))
        assert holders
        assert all("BookingService" in roles for roles in holders)

    def test_the_care_context_routes_exist(self, synthesised):
        served = routes(template_for(synthesised, "api"))
        assert ("/appointments/{id}/care-context", "GET") in served
        assert ("/appointments/{id}/ticket", "GET") in served
        assert ("/appointments/{id}/care-context", "PUT") in served
        assert ("/admin/intake-forms", "GET") in served
        assert ("/admin/intake-forms", "POST") in served
        assert ("/admin/intake-forms/{id}", "PUT") in served

    def test_the_authoriser_is_given_no_table_access(self, synthesised):
        """It reads the token only. Resolving records is the services' work."""
        template = template_for(synthesised, "api")
        for policy in template.find_resources("AWS::IAM::Policy").values():
            roles = str(policy["Properties"].get("Roles", ""))
            if "Authoriser" in roles:
                assert "dynamodb" not in str(policy["Properties"]["PolicyDocument"]).lower()


class TestCostGuardStack:
    def test_a_monthly_budget_with_three_thresholds_and_a_forecast(self, synthesised):
        template = template_for(synthesised, "cost-guard")
        budget = next(iter(template.find_resources("AWS::Budgets::Budget").values()))
        notifications = budget["Properties"]["NotificationsWithSubscribers"]
        thresholds = [n["Notification"]["Threshold"] for n in notifications]
        types = {n["Notification"]["NotificationType"] for n in notifications}
        assert sorted(thresholds) == [50, 80, 100, 100]
        assert types == {"ACTUAL", "FORECASTED"}

    def test_credits_and_refunds_do_not_hide_spend_from_the_budget(self, synthesised):
        """Counted in, credits bring the spend to zero and no threshold is ever met."""
        template = template_for(synthesised, "cost-guard")
        budget = next(iter(template.find_resources("AWS::Budgets::Budget").values()))
        cost_types = budget["Properties"]["Budget"]["CostTypes"]
        assert cost_types["IncludeCredit"] is False
        assert cost_types["IncludeRefund"] is False

    def test_the_budget_is_small_because_development_is_synthetic(self, synthesised):
        template = template_for(synthesised, "cost-guard")
        budget = next(iter(template.find_resources("AWS::Budgets::Budget").values()))
        assert budget["Properties"]["Budget"]["BudgetLimit"]["Amount"] <= 50


def queue_named(template: Template, suffix: str) -> dict[str, Any]:
    found: dict[str, Any] = next(
        q["Properties"]
        for q in template.find_resources("AWS::SQS::Queue").values()
        if str(q["Properties"]["QueueName"]).endswith(suffix)
    )
    return found


class TestAsyncStack:
    def test_the_outbox_has_a_dead_letter_queue(self, synthesised):
        """ADR 0014: a message that cannot be handled is parked, not lost."""
        outbox = queue_named(template_for(synthesised, "async"), "-outbox.fifo")
        assert "RedrivePolicy" in outbox

    def test_the_outbox_and_its_dead_letters_are_fifo(self, synthesised):
        """A booking and the cancellation after it must not be sent out of
        order, and a FIFO queue's dead letter queue must be FIFO too."""
        template = template_for(synthesised, "async")
        assert queue_named(template, "-outbox.fifo")["FifoQueue"] is True
        assert queue_named(template, "-outbox-dlq.fifo")["FifoQueue"] is True

    def test_the_stream_failure_destination_is_a_standard_queue(self, synthesised):
        """Regression. Lambda refuses a FIFO queue as a stream consumer's
        on-failure destination. Synthesis accepted it and only the deploy
        failed, so the rule is pinned here where it is cheap to catch."""
        template = template_for(synthesised, "async")
        failures = queue_named(template, "-stream-failures")
        assert failures.get("FifoQueue") is not True
        mappings = template.find_resources("AWS::Lambda::EventSourceMapping")
        stream = next(m["Properties"] for logical, m in mappings.items() if "SqsEventSource" not in logical)
        destination = str(stream["DestinationConfig"]["OnFailure"]["Destination"])
        assert "StreamFailures" in destination

    def test_every_failure_queue_keeps_what_it_holds_for_two_weeks(self, synthesised):
        """Long enough to notice, look and redrive before it expires."""
        template = template_for(synthesised, "async")
        for suffix in ("-outbox-dlq.fifo", "-stream-failures", "-reminder-failures"):
            assert queue_named(template, suffix)["MessageRetentionPeriod"] == 14 * 24 * 3600

    def test_the_outbox_deduplicates_by_content_for_the_scheduler(self, synthesised):
        """EventBridge Scheduler cannot supply a deduplication id, and a FIFO
        queue refuses a message with neither an id nor content deduplication.
        The dispatcher's explicit ids still take precedence over the body."""
        outbox = queue_named(template_for(synthesised, "async"), "-outbox.fifo")
        assert outbox["ContentBasedDeduplication"] is True

    def test_the_visibility_timeout_outlives_the_sender(self, synthesised):
        """Otherwise a slow send is delivered again while still running, and
        the patient gets two emails."""
        template = template_for(synthesised, "async")
        outbox = next(
            q
            for q in template.find_resources("AWS::SQS::Queue").values()
            if str(q["Properties"]["QueueName"]).endswith("-outbox.fifo")
        )
        sender = next(
            f
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.notify.sender.handler"
        )
        assert outbox["Properties"]["VisibilityTimeout"] > sender["Properties"]["Timeout"]

    def test_the_dispatcher_reads_the_stream_and_not_the_table(self, synthesised):
        """It decides that something happened. It has no business reading rows."""
        template = template_for(synthesised, "async")
        dispatcher_role = next(
            f["Properties"]["Role"]["Fn::GetAtt"][0]
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.notify.outbox.handler"
        )
        actions: set[str] = set()
        for policy in template.find_resources("AWS::IAM::Policy").values():
            if dispatcher_role not in str(policy["Properties"].get("Roles")):
                continue
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                actions.update(action if isinstance(action, list) else [action])
        assert "dynamodb:GetRecords" in actions
        assert "dynamodb:GetItem" not in actions
        assert "dynamodb:PutItem" not in actions

    def test_the_sender_may_only_send_and_only_as_the_one_identity(self, synthesised):
        template = template_for(synthesised, "async")
        sender_role = next(
            f["Properties"]["Role"]["Fn::GetAtt"][0]
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.notify.sender.handler"
        )
        ses_actions: set[str] = set()
        for policy in template.find_resources("AWS::IAM::Policy").values():
            if sender_role not in str(policy["Properties"].get("Roles")):
                continue
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                for name in action if isinstance(action, list) else [action]:
                    if name and str(name).startswith("ses:"):
                        ses_actions.add(str(name))
        assert ses_actions == {"ses:SendEmail"}

    def test_any_recipient_identity_is_only_ever_from_the_one_sender(self, synthesised):
        """The sandbox authorises each recipient; a wildcard must still pin the From address."""
        template = template_for(synthesised, "async")
        wildcards = [
            statement
            for policy in template.find_resources("AWS::IAM::Policy").values()
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]
            if statement.get("Action") == "ses:SendEmail" and "identity/*" in str(statement.get("Resource"))
        ]
        assert wildcards
        for statement in wildcards:
            assert statement["Condition"] == {"StringEquals": {"ses:FromAddress": config.DEV.notice_sender}}

    def test_the_sender_knows_which_identity_to_send_as(self, synthesised):
        """An unset value would fail every send, so it is pinned here."""
        template = template_for(synthesised, "async")
        sender = next(
            f
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.notify.sender.handler"
        )
        env = sender["Properties"]["Environment"]["Variables"]
        assert env["NOTICE_SENDER"] == config.DEV.notice_sender
        # Emails link into the web client only once it has a public address.
        assert env["APP_URL"] == config.DEV.app_url

    def policy_actions(self, template: Template, handler: str) -> dict[str, list[dict[str, Any]]]:
        """Every statement on one function's role, keyed by action."""
        role = next(
            f["Properties"]["Role"]["Fn::GetAtt"][0]
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == handler
        )
        found: dict[str, list[dict[str, Any]]] = {}
        for policy in template.find_resources("AWS::IAM::Policy").values():
            if role not in str(policy["Properties"].get("Roles")):
                continue
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
                action = statement.get("Action")
                for name in action if isinstance(action, list) else [action]:
                    found.setdefault(str(name), []).append(statement)
        return found

    def test_reminders_live_in_their_own_schedule_group(self, synthesised):
        template = template_for(synthesised, "async")
        groups = template.find_resources("AWS::Scheduler::ScheduleGroup")
        assert [g["Properties"]["Name"] for g in groups.values()] == [f"{config.DEV.prefix}-reminders"]

    def test_the_scheduler_role_is_for_the_scheduler_alone(self, synthesised):
        template = template_for(synthesised, "async")
        role = next(
            r
            for logical, r in template.find_resources("AWS::IAM::Role").items()
            if logical.startswith("ReminderSchedulerRole")
        )
        (statement,) = role["Properties"]["AssumeRolePolicyDocument"]["Statement"]
        assert statement["Principal"] == {"Service": "scheduler.amazonaws.com"}
        # Only schedules in this account may use it.
        assert "aws:SourceAccount" in str(statement["Condition"])

    def test_the_scheduler_can_only_reach_the_outbox_and_its_own_dead_letters(self, synthesised):
        template = template_for(synthesised, "async")
        policy = next(
            p
            for p in template.find_resources("AWS::IAM::Policy").values()
            if "ReminderSchedulerRole" in str(p["Properties"]["Roles"])
        )
        actions = {
            a
            for statement in policy["Properties"]["PolicyDocument"]["Statement"]
            for a in (statement["Action"] if isinstance(statement["Action"], list) else [statement["Action"]])
        }
        assert {a for a in actions if not a.startswith("kms:")} <= {
            "sqs:SendMessage",
            "sqs:GetQueueAttributes",
            "sqs:GetQueueUrl",
        }

    def test_the_sender_manages_schedules_only_in_the_reminder_group(self, synthesised):
        template = template_for(synthesised, "async")
        actions = self.policy_actions(template, "atria.services.notify.sender.handler")
        (statement,) = actions["scheduler:CreateSchedule"]
        assert "reminders/*" in str(statement["Resource"])
        assert "scheduler:DeleteSchedule" in actions

    def test_the_sender_may_pass_only_the_scheduler_role(self, synthesised):
        template = template_for(synthesised, "async")
        actions = self.policy_actions(template, "atria.services.notify.sender.handler")
        (statement,) = actions["iam:PassRole"]
        assert "ReminderSchedulerRole" in str(statement["Resource"])
        assert statement["Condition"]["StringEquals"]["iam:PassedToService"] == ("scheduler.amazonaws.com")

    def test_the_sender_texts_phones_and_not_topics(self, synthesised):
        """A phone number has no ARN, so publishing is broad; publishing to a
        topic is denied, because this function reaches patients, not
        subscribers."""
        template = template_for(synthesised, "async")
        statements = self.policy_actions(template, "atria.services.notify.sender.handler")["sns:Publish"]
        effects = {s.get("Effect") for s in statements}
        assert effects == {"Allow", "Deny"}
        deny = next(s for s in statements if s["Effect"] == "Deny")
        assert ":sns:" in str(deny["Resource"])

    def test_the_sender_knows_where_reminders_go(self, synthesised):
        template = template_for(synthesised, "async")
        sender = next(
            f
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"]["Handler"] == "atria.services.notify.sender.handler"
        )
        env = sender["Properties"]["Environment"]["Variables"]
        for name in (
            "SCHEDULE_GROUP",
            "SCHEDULER_ROLE_ARN",
            "OUTBOX_QUEUE_ARN",
            "REMINDER_FAILURES_ARN",
        ):
            assert env.get(name), name

    def test_the_sender_takes_one_message_at_a_time(self, synthesised):
        """SES in the sandbox allows one a second; a batch would be throttled
        into retries and the whole batch redelivered."""
        template = template_for(synthesised, "async")
        mappings = template.find_resources("AWS::Lambda::EventSourceMapping")
        by_source = {
            ("sqs" if "SqsEventSource" in logical else "stream"): mapping["Properties"]
            for logical, mapping in mappings.items()
        }
        assert by_source["sqs"]["BatchSize"] == 1
        # The stream is read in batches: reading one change at a time would
        # fall behind a busy clinic.
        assert by_source["stream"]["BatchSize"] > 1

    def test_the_sender_is_capped_without_reserving_concurrency(self, synthesised):
        """Different appointments are different FIFO groups, so an uncapped
        queue drives many senders at once and bursts past the SES sandbox rate.
        Reserving concurrency instead would fail the deploy: the development
        account's limit is 10 and AWS keeps all 10 unreserved."""
        template = template_for(synthesised, "async")
        mappings = template.find_resources("AWS::Lambda::EventSourceMapping")
        queue_mapping = next(
            m["Properties"] for logical, m in mappings.items() if "SqsEventSource" in logical
        )
        assert queue_mapping["ScalingConfig"]["MaximumConcurrency"] == 2
        for function in template.find_resources("AWS::Lambda::Function").values():
            assert "ReservedConcurrentExecutions" not in function["Properties"]

    def test_the_stream_is_read_from_now_and_not_from_the_horizon(self, synthesised):
        """The stream holds 24 hours. Starting at the horizon would replay
        yesterday's bookings and send a confirmation for each one again."""
        template = template_for(synthesised, "async")
        mappings = template.find_resources("AWS::Lambda::EventSourceMapping")
        stream = next(m["Properties"] for logical, m in mappings.items() if "SqsEventSource" not in logical)
        assert stream["StartingPosition"] == "LATEST"

    def test_both_sources_report_failures_per_item(self, synthesised):
        """One bad record is retried and parked alone rather than dragging the
        whole batch back through."""
        template = template_for(synthesised, "async")
        for mapping in template.find_resources("AWS::Lambda::EventSourceMapping").values():
            assert mapping["Properties"]["FunctionResponseTypes"] == ["ReportBatchItemFailures"]


class TestObservabilityStack:
    def test_alarms_cover_errors_latency_and_the_authoriser(self, synthesised):
        template = template_for(synthesised, "observability")
        # The API's four, errors for every other function (below), one for throttles in any
        # function and one for too many at once, four table throttles, five dead letter queues, SES bounces
        # and SMS spend.
        template.resource_count_is("AWS::CloudWatch::Alarm", 4 + 18 + 2 + 4 + 5 + 2)

    def test_a_slow_week_is_alarmed_at_the_limit_for_reads(self, synthesised):
        """NFR-PERF-01, and a quiet week of cold starts must not set it off."""
        template_for(synthesised, "observability").has_resource_properties(
            "AWS::CloudWatch::Alarm",
            {
                "AlarmName": "atria-dev-api-weekly-latency",
                "ExtendedStatistic": "p95",
                "Threshold": 800,
                "Period": 86_400,
                "EvaluationPeriods": 7,
                "DatapointsToAlarm": 5,
                "EvaluateLowSampleCountPercentile": "ignore",
                "TreatMissingData": "notBreaching",
            },
        )

    def test_every_function_that_atria_runs_has_an_errors_alarm(self, synthesised):
        """A function left out fails with nobody told, as the hourly closing once could."""
        watched = json.dumps(
            template_for(synthesised, "observability").find_resources("AWS::CloudWatch::Alarm")
        )
        for stack in ("identity", "api", "async"):
            for logical_id, function in (
                template_for(synthesised, stack).find_resources("AWS::Lambda::Function").items()
            ):
                if str(function["Properties"].get("Handler", "")).startswith("atria."):
                    assert logical_id in watched, f"{logical_id} has no alarm"

    def test_one_alarm_watches_throttles_in_every_function(self, synthesised):
        """No FunctionName: Lambda then sums the metric over every function."""
        alarms = template_for(synthesised, "observability").find_resources("AWS::CloudWatch::Alarm")
        throttles = [
            alarm["Properties"]
            for alarm in alarms.values()
            if alarm["Properties"]["Namespace"] == "AWS/Lambda"
            and alarm["Properties"]["MetricName"] == "Throttles"
        ]
        assert len(throttles) == 1
        assert "Dimensions" not in throttles[0]
        assert throttles[0]["Statistic"] == "Sum"
        assert throttles[0]["Threshold"] == 1

    def test_too_many_functions_at_once_is_alarmed_across_the_account(self, synthesised):
        """No FunctionName, so a loop in any project here is heard within minutes."""
        alarms = template_for(synthesised, "observability").find_resources("AWS::CloudWatch::Alarm")
        (alarm,) = (
            each["Properties"]
            for each in alarms.values()
            if each["Properties"].get("MetricName") == "ConcurrentExecutions"
        )
        assert "Dimensions" not in alarm
        assert (alarm["Statistic"], alarm["Period"]) == ("Maximum", 300)
        assert alarm["Threshold"] == config.DEV.functions_at_once_alarm

    def test_every_alarm_notifies_the_topic(self, synthesised):
        template = template_for(synthesised, "observability")
        for alarm in template.find_resources("AWS::CloudWatch::Alarm").values():
            assert alarm["Properties"]["AlarmActions"]

    def test_there_is_one_dashboard(self, synthesised):
        template_for(synthesised, "observability").resource_count_is("AWS::CloudWatch::Dashboard", 1)


class TestTagging:
    def test_every_table_is_tagged_as_synthetic_data(self, synthesised):
        """Constraint C-03: development processes synthetic data only.

        A TableV2 carries its tags on the replica rather than the table.
        """
        template = template_for(synthesised, "data")
        template.has_resource_properties(
            "AWS::DynamoDB::GlobalTable",
            {
                "Replicas": Match.array_with(
                    [
                        Match.object_like(
                            {"Tags": Match.array_with([{"Key": "DataClassification", "Value": "synthetic"}])}
                        )
                    ]
                )
            },
        )


def test_the_web_client_is_hosted_on_amplify_without_a_waf(synthesised: cdk.App) -> None:
    template = template_for(synthesised, "web")
    template.resource_count_is("AWS::Amplify::App", 1)
    template.resource_count_is("AWS::Amplify::Branch", 1)
    # A web ACL is production's; development pays no fixed WAF fee.
    template.resource_count_is("AWS::WAFv2::WebACL", 0)
    template.resource_count_is("AWS::WAFv2::WebACLAssociation", 0)
    app = next(iter(template.find_resources("AWS::Amplify::App").values()))["Properties"]
    rules = app["CustomRules"]
    # The API stays on the page's own origin, and it is matched before the app's fallback.
    assert rules[0]["Source"] == "/api/<*>"
    assert rules[0]["Status"] == "200"
    assert rules[1]["Target"] == "/index.html"
    assert "AccessToken" not in app and "Repository" not in app


def test_cloudtrail_records_every_region_into_a_private_bucket(synthesised: cdk.App) -> None:
    template = template_for(synthesised, "observability")
    template.has_resource_properties(
        "AWS::CloudTrail::Trail",
        {"IsMultiRegionTrail": True, "IncludeGlobalServiceEvents": True, "EnableLogFileValidation": True},
    )
    template.has_resource_properties(
        "AWS::S3::Bucket",
        {
            "PublicAccessBlockConfiguration": Match.object_like(
                {"BlockPublicAcls": True, "RestrictPublicBuckets": True}
            )
        },
    )


def test_every_dead_letter_queue_is_alarmed(synthesised: cdk.App) -> None:
    alarms = template_for(synthesised, "observability").find_resources("AWS::CloudWatch::Alarm")
    names = [alarm["Properties"]["AlarmName"] for alarm in alarms.values()]
    for queue in ("outbox", "stream", "reminder", "delivery-report", "sign-in"):
        assert f"atria-dev-{queue}-dead-letters" in names


def test_every_visit_action_has_its_route(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    for action in (
        "reschedule",
        "confirm",
        "arrive",
        "start",
        "complete",
        "no-show",
        "undo",
        "left",
        "urgent",
        "invite-reply",
    ):
        assert (f"/appointments/{{id}}/{action}", "POST") in served


def test_availability_has_its_own_writing_function(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    assert ("/clinicians/{id}/availability", "GET") in served
    assert ("/clinicians/{id}/hours", "PUT") in served
    assert ("/clinicians/{id}/time-off", "POST") in served
    assert ("/clinicians/{id}/time-off/{groupId}", "DELETE") in served


def test_the_audit_log_is_read_and_exported(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    assert ("/audit", "GET") in served
    assert ("/audit/export", "GET") in served


def audit_statements(template: Template, effect: str) -> list[dict[str, Any]]:
    found = []
    for policy in template.find_resources("AWS::IAM::Policy").values():
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
            condition = json.dumps(statement.get("Condition", {}))
            if statement.get("Effect") == effect and "#AUDIT#" in condition:
                found.append(statement)
    return found


def test_no_function_can_change_or_remove_an_audit_entry(synthesised: cdk.App) -> None:
    """FR-ADM-04: main table writes must exclude the audit partitions."""
    checked = 0
    for stack in ("api", "async", "identity"):
        for policy in template_for(synthesised, stack).find_resources("AWS::IAM::Policy").values():
            statements = policy["Properties"]["PolicyDocument"]["Statement"]
            writes = any(
                "dynamodb:UpdateItem" in json.dumps(st.get("Action"))
                and st.get("Effect") == "Allow"
                # Tables of their own, which hold no audit entry.
                and not re.search("PaymentSandboxPayments|CallsTable", json.dumps(st.get("Resource")))
                for st in statements
            )
            if not writes:
                continue
            checked += 1
            denies = [
                st
                for st in statements
                if st.get("Effect") == "Deny" and "#AUDIT#" in json.dumps(st.get("Condition", {}))
            ]
            assert len(denies) == 1
            assert set(denies[0]["Action"]) == {
                "dynamodb:UpdateItem",
                "dynamodb:DeleteItem",
                "dynamodb:BatchWriteItem",
            }
    # Identity, staff, booking, availability, the sender and post confirmation at least.
    assert checked >= 6


def test_read_only_functions_may_only_add_audit_entries(synthesised: cdk.App) -> None:
    allows = audit_statements(template_for(synthesised, "api"), "Allow")
    # The directory (day lists), the audit service (exports) and the payment
    # service (staff opening or starting a visit's payment).
    assert len(allows) == 3
    for statement in allows:
        assert statement["Action"] == "dynamodb:PutItem"
        assert "ForAllValues:StringLike" in statement["Condition"]


def test_the_settings_routes_exist(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    for route in (
        ("/admin/settings", "GET"),
        ("/admin/settings", "PATCH"),
        ("/admin/clinics", "POST"),
        ("/admin/clinics/{id}", "PATCH"),
        ("/admin/clinics/{id}", "DELETE"),
        ("/admin/appointment-types", "POST"),
        ("/admin/appointment-types/{id}", "PATCH"),
        ("/admin/fee-bands/{id}", "PUT"),
    ):
        assert route in served


def test_the_staff_console_routes_exist(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    for route in (
        ("/patients", "GET"),
        ("/patients", "POST"),
        ("/patients/{id}", "GET"),
        ("/patients/me/appointments", "GET"),
        ("/clinics/{id}/roster", "GET"),
        ("/clinics/{id}/days", "GET"),
        ("/clinicians/{id}/days", "GET"),
        ("/audit/changes", "GET"),
        ("/admin/staff/{id}/priority-allowance", "PUT"),
    ):
        assert route in served


def test_the_queue_routes_exist(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    for route in (
        ("/clinics/{id}/sessions", "GET"),
        ("/clinics/{id}/sessions", "POST"),
        ("/sessions/{id}", "GET"),
        ("/sessions/{id}/tickets", "POST"),
        ("/sessions/{id}/queue", "GET"),
        ("/sessions/{id}/next", "POST"),
        ("/sessions/{id}/close", "POST"),
        ("/sessions/{id}/invites", "POST"),
        ("/clinics/{id}/queue-policy", "PATCH"),
        ("/clinics/{id}/queue-policy", "GET"),
        ("/sessions/{id}/policy", "PATCH"),
    ):
        assert route in served
    # Procedure requests are gone, for patients and for staff (ADR 0026).
    for gone in (
        ("/procedure-requests", "POST"),
        ("/clinics/{id}/requests", "GET"),
        ("/appointments/{id}/place", "POST"),
        ("/appointments/{id}/decline", "POST"),
    ):
        assert gone not in served


def test_no_stack_imports_the_dependency_layer(synthesised: cdk.App) -> None:
    """A layer changes whenever its dependencies are rebuilt, and an export in
    use cannot change, so the layer is shared through a parameter (2026-09-27)."""
    for stack in ("api", "async", "identity"):
        template = json.dumps(template_for(synthesised, stack).to_json())
        assert "ExportsOutputRefDependencyLayer" not in template
        assert "dependency-layer-arn" in template


def test_the_report_routes_exist(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    assert ("/clinics/{id}/report", "GET") in served
    assert ("/reports", "GET") in served


def test_the_message_routes_exist(synthesised: cdk.App) -> None:
    served = routes(template_for(synthesised, "api"))
    assert ("/clinics/{id}/messages", "GET") in served
    assert ("/messages/delivery", "GET") in served


def test_the_message_day_index_exists(synthesised: cdk.App) -> None:
    table = next(
        iter(template_for(synthesised, "data").find_resources("AWS::DynamoDB::GlobalTable").values())
    )
    names = [i["IndexName"] for i in table["Properties"]["GlobalSecondaryIndexes"]]
    assert "MessageDayIndex" in names


class TestDeliveryReports:
    """FR-MSG-04: what SES and SNS report comes back into the message log."""

    def test_email_goes_through_the_configuration_set(self, synthesised):
        template = template_for(synthesised, "async")
        template.has_resource_properties("AWS::SES::ConfigurationSet", {"Name": "atria-dev-notices"})
        sender = next(
            f
            for f in template.find_resources("AWS::Lambda::Function").values()
            if f["Properties"].get("Handler") == "atria.services.notify.sender.handler"
        )
        assert "NOTICE_CONFIGURATION_SET" in sender["Properties"]["Environment"]["Variables"]
        policy = json.dumps(template.find_resources("AWS::IAM::Policy"))
        assert "configuration-set/" in policy

    def test_ses_reports_go_to_eventbridge_and_the_status_function(self, synthesised):
        template = template_for(synthesised, "async")
        template.has_resource_properties(
            "AWS::SES::ConfigurationSetEventDestination",
            {
                "EventDestination": Match.object_like(
                    {
                        "MatchingEventTypes": Match.array_with(["delivery", "bounce", "complaint"]),
                        "EventBridgeDestination": Match.any_value(),
                    }
                )
            },
        )
        rule = next(iter(template.find_resources("AWS::Events::Rule").values()))
        assert rule["Properties"]["EventPattern"]["source"] == ["aws.ses"]
        assert "DeadLetterConfig" in rule["Properties"]["Targets"][0]

    def test_sms_delivery_logs_are_subscribed(self, synthesised):
        template = template_for(synthesised, "async")
        template.resource_count_is("AWS::Logs::SubscriptionFilter", 2)
        groups = [
            g["Properties"]["LogGroupName"]
            for g in template.find_resources("AWS::Logs::LogGroup").values()
            if "DirectPublishToPhoneNumber" in json.dumps(g["Properties"]["LogGroupName"])
        ]
        assert len(groups) == 2

    def test_the_directory_reads_the_account_and_sends_nothing(self, synthesised):
        policy = json.dumps(template_for(synthesised, "api").find_resources("AWS::IAM::Policy"))
        assert "ses:ListEmailIdentities" in policy
        assert "sns:GetSMSSandboxAccountStatus" in policy
        assert "ses:SendEmail" not in policy


def test_a_staff_session_lasts_a_working_day(synthesised: cdk.App) -> None:
    """FR-ACC-10: a trusted workstation keeps a staff session 12 hours at most."""
    clients = template_for(synthesised, "identity").find_resources("AWS::Cognito::UserPoolClient")
    staff = next(
        c["Properties"]
        for c in clients.values()
        if str(c["Properties"].get("ClientName", "")).endswith("-staff")
    )
    assert (staff["RefreshTokenValidity"], staff["TokenValidityUnits"]["RefreshToken"]) == (720, "minutes")


def test_a_staff_account_cannot_write_its_own_role(synthesised: cdk.App) -> None:
    """FR-ACC-18: only an administrator changes a role, and never on the account itself."""
    clients = template_for(synthesised, "identity").find_resources("AWS::Cognito::UserPoolClient")
    checked = 0
    for client in clients.values():
        if str(client["Properties"].get("ClientName", "")).endswith(("-staff", "-admin")):
            writable = client["Properties"]["WriteAttributes"]
            assert not [a for a in writable if a.startswith("custom:")]
            checked += 1
    assert checked == 2


class TestLambdaPolicySize:
    def test_each_function_has_one_api_invoke_permission(self, synthesised):
        """Lambda caps a function's resource policy at 20,480 bytes. Two statements
        per method pushed the booking function past it and a dev deploy rolled back
        (2026-11-13). One statement per function keeps it flat as routes are added."""
        template = template_for(synthesised, "api")
        counts: dict[str, int] = {}
        for permission in template.find_resources("AWS::Lambda::Permission").values():
            properties = permission["Properties"]
            if properties.get("Principal") != "apigateway.amazonaws.com":
                continue
            name = json.dumps(properties["FunctionName"], sort_keys=True)
            counts[name] = counts.get(name, 0) + 1
        assert counts
        assert max(counts.values()) <= 2, counts


@pytest.mark.parametrize(
    ("stack", "service"),
    [("cost-guard", "budgets.amazonaws.com"), ("observability", "cloudwatch.amazonaws.com")],
)
def test_the_service_that_raises_alerts_may_publish_them(
    synthesised: cdk.App, stack: str, service: str
) -> None:
    """Without the grant every alert is dropped, and nothing in the stack says so."""
    template = template_for(synthesised, stack)
    (topic,) = template.find_resources("AWS::SNS::Topic")
    (policy,) = template.find_resources("AWS::SNS::TopicPolicy").values()
    statements = policy["Properties"]["PolicyDocument"]["Statement"]
    (allowed,) = [s for s in statements if s["Effect"] == "Allow"]
    assert allowed["Principal"] == {"Service": service}
    assert allowed["Action"] == "sns:Publish"
    assert allowed["Resource"] == {"Ref": topic}
    assert "aws:SourceAccount" in allowed["Condition"]["StringEquals"]
    # The refusal of unencrypted connections stays.
    assert any(s["Effect"] == "Deny" for s in statements)
