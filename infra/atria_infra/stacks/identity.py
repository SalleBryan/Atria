"""IdentityStack: the Cognito user pool and its three app clients.

Three clients because the three audiences differ: patients may sign in with
Google, staff may not, and the administration console is separate again
(ADR 0015, and the identity section of the Technical Document).

Roles are fixed on the account at creation and are carried as claims, so a
signed-in session cannot change role.

Cognito puts custom attributes in the id token but not the access token, and
the API authorises on the access token, so a pre-token generation trigger adds
the tenant, person and role claims. Without it the authoriser has a verified
token it cannot resolve a caller from.
"""

from __future__ import annotations

import pathlib
from typing import Any

from aws_cdk import Duration, RemovalPolicy, SecretValue, Stack
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_events as events
from aws_cdk import aws_events_targets as targets
from aws_cdk import aws_iam as iam
from aws_cdk import aws_sqs as sqs
from constructs import Construct

from atria_infra.config import Environment
from atria_infra.stacks.data import DataStack
from atria_infra.stacks.platform import (
    PlatformStack,
    grant_audit_write,
    grant_table_write,
    service_function,
)

# The Cognito calls a sign-in is made of; a test holds them to atria.core.sign_ins.
SIGN_IN_CALLS = [
    "InitiateAuth",
    "RespondToAuthChallenge",
    "AdminInitiateAuth",
    "AdminRespondToAuthChallenge",
]


class IdentityStack(Stack):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        settings: Environment,
        *,
        platform: PlatformStack,
        data: DataStack,
        build_dir: pathlib.Path,
        **kwargs: Any,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        layer = platform.layer_in(self)
        self.settings = settings
        retain = RemovalPolicy.RETAIN if settings.removal_protection else RemovalPolicy.DESTROY

        self.user_pool = cognito.UserPool(
            self,
            "UserPool",
            user_pool_name=f"{settings.prefix}-users",
            self_sign_up_enabled=True,
            sign_in_aliases=cognito.SignInAliases(email=True, phone=True),
            sign_in_case_sensitive=False,
            # The phone is verified by one-time code in the application, not by
            # Cognito, because it must be verified whatever the identity
            # provider returned (ADR 0009, FR-ACC-15).
            auto_verify=cognito.AutoVerifiedAttrs(email=True),
            standard_attributes=cognito.StandardAttributes(
                given_name=cognito.StandardAttribute(required=True, mutable=True),
                family_name=cognito.StandardAttribute(required=True, mutable=True),
                phone_number=cognito.StandardAttribute(required=False, mutable=True),
                email=cognito.StandardAttribute(required=False, mutable=True),
                locale=cognito.StandardAttribute(required=False, mutable=True),
            ),
            custom_attributes={
                # Set by the service when the account is created, read by the
                # pre-token generation trigger. Immutable: a person's tenant and
                # the person record behind the account do not change.
                "tenantId": cognito.StringAttribute(min_len=1, max_len=64, mutable=False),
                "personId": cognito.StringAttribute(min_len=1, max_len=64, mutable=False),
                # Comma separated role names. Changed only by an administrator
                # through the staff roles endpoint, effective at next sign-in.
                "roles": cognito.StringAttribute(min_len=1, max_len=256, mutable=True),
                # The join code a new patient was given (ADR 0049), read once
                # by the post-confirmation trigger. Written as the account is
                # made and never after.
                "hospitalCode": cognito.StringAttribute(min_len=1, max_len=32, mutable=False),
            },
            password_policy=cognito.PasswordPolicy(
                min_length=12,
                require_lowercase=True,
                require_uppercase=True,
                require_digits=True,
                require_symbols=False,
                # A week: a batch of accounts handed out before a weekend or a
                # holiday outlived three days, and an expired temporary
                # password can only be replaced by an administrator.
                temp_password_validity=Duration.days(7),
            ),
            mfa=cognito.Mfa.OPTIONAL,
            mfa_second_factor=cognito.MfaSecondFactor(sms=True, otp=True),
            account_recovery=cognito.AccountRecovery.EMAIL_AND_PHONE_WITHOUT_MFA,
            feature_plan=cognito.FeaturePlan.ESSENTIALS,
            removal_policy=retain,
            # Cognito keeps no copy of its accounts, so nothing brings a deleted pool back.
            deletion_protection=True if settings.removal_protection else None,
            email=cognito.UserPoolEmail.with_ses(from_email=settings.notice_sender, from_name="Atria")
            if settings.accounts_email_from_sender
            else None,
        )

        # SRP only: the password never crosses the wire. Development adds the
        # admin password flow so a smoke test can sign in without SRP.
        common_auth_flows = cognito.AuthFlow(user_srp=True, user_password=False)
        staff_auth_flows = cognito.AuthFlow(
            user_srp=True,
            user_password=False,
            admin_user_password=settings.admin_password_auth,
        )
        refresh = Duration.days(30)
        access = Duration.hours(1)
        # What a person may write on their own staff account. Left unset, the
        # client may write every attribute of the pool. The patient client is
        # left unset because Google's sign-in writes through it; nothing reads
        # a role or a hospital from an account's attributes (ADR 0017).
        staff_writes = cognito.ClientAttributes().with_standard_attributes(
            email=True, phone_number=True, given_name=True, family_name=True
        )

        # Google, for patients only (FR-ACC-02). Both halves of the OAuth
        # client are resolved from Secrets Manager by CloudFormation at deploy
        # time, so the template carries a reference and never the value
        # (BR-10, guarded by infra/tests/test_secrets.py).
        patient_providers = [cognito.UserPoolClientIdentityProvider.COGNITO]
        self.google: cognito.UserPoolIdentityProviderGoogle | None = None
        if settings.auth_domain_prefix:
            self.domain = self.user_pool.add_domain(
                "Domain",
                cognito_domain=cognito.CognitoDomainOptions(domain_prefix=settings.auth_domain_prefix),
            )
        if settings.google_secret_name:

            def google_field(name: str) -> SecretValue:
                return SecretValue.secrets_manager(settings.google_secret_name, json_field=name)

            self.google = cognito.UserPoolIdentityProviderGoogle(
                self,
                "Google",
                user_pool=self.user_pool,
                client_id=google_field("clientId").unsafe_unwrap(),
                client_secret_value=google_field("clientSecret"),
                scopes=["openid", "email", "profile"],
                # What the post-confirmation trigger needs to write the person.
                # Google supplies no phone; it is verified in the app instead
                # (ADR 0009), whatever the provider.
                attribute_mapping=cognito.AttributeMapping(
                    email=cognito.ProviderAttribute.GOOGLE_EMAIL,
                    email_verified=cognito.ProviderAttribute.other("email_verified"),
                    given_name=cognito.ProviderAttribute.GOOGLE_GIVEN_NAME,
                    family_name=cognito.ProviderAttribute.GOOGLE_FAMILY_NAME,
                ),
            )
            patient_providers.append(cognito.UserPoolClientIdentityProvider.GOOGLE)

        self.patient_client = self.user_pool.add_client(
            "PatientClient",
            user_pool_client_name=f"{settings.prefix}-patient",
            auth_flows=common_auth_flows,
            # Google is offered to patients only. Staff sign in to the account
            # an administrator created for them.
            supported_identity_providers=patient_providers,
            o_auth=cognito.OAuthSettings(
                flows=cognito.OAuthFlows(authorization_code_grant=True),
                scopes=[cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
                callback_urls=list(settings.oauth_callback_urls) or None,
                logout_urls=list(settings.oauth_logout_urls) or None,
            )
            if self.google
            else None,
            access_token_validity=access,
            id_token_validity=access,
            refresh_token_validity=refresh,
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
        )
        if self.google:
            self.patient_client.node.add_dependency(self.google)

        self.staff_client = self.user_pool.add_client(
            "StaffClient",
            user_pool_client_name=f"{settings.prefix}-staff",
            auth_flows=staff_auth_flows,
            supported_identity_providers=[cognito.UserPoolClientIdentityProvider.COGNITO],
            access_token_validity=access,
            id_token_validity=access,
            # A working day: a staff console runs on a shared desk machine, and
            # "trust this workstation" keeps a session for 12 hours at most
            # (FR-ACC-10), which this enforces whatever the browser keeps.
            refresh_token_validity=Duration.hours(12),
            write_attributes=staff_writes,
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
        )

        self.admin_client = self.user_pool.add_client(
            "AdminClient",
            user_pool_client_name=f"{settings.prefix}-admin",
            auth_flows=common_auth_flows,
            supported_identity_providers=[cognito.UserPoolClientIdentityProvider.COGNITO],
            access_token_validity=Duration.minutes(30),
            id_token_validity=Duration.minutes(30),
            refresh_token_validity=Duration.days(1),
            write_attributes=staff_writes,
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
        )

        # Cognito must be able to resolve the caller from the access token, so
        # the trigger reads the person record (ADR 0017) and copies the
        # tenant, staff membership, clinic and patient profile it finds into
        # the token. An account with no record gets no claims and is refused, so
        # the trigger must be able to read the table.
        self.pre_token = service_function(
            self,
            "PreToken",
            settings=settings,
            build_dir=build_dir,
            layer=layer,
            handler="atria.services.identity.pre_token.handler",
            description="Adds the tenant, person and role claims to the access token",
            environment={
                "POWERTOOLS_SERVICE_NAME": "atria",
                "POWERTOOLS_LOG_LEVEL": "INFO",
                "ENVIRONMENT": settings.name,
                "MAIN_TABLE": data.main_table.table_name,
            },
            timeout_seconds=5,
            # On the sign-in path, where every millisecond is one a person waits.
            memory_mb=512,
        )
        # Read only: the trigger never writes, and it must not be able to.
        data.main_table.grant_read_data(self.pre_token)
        # For an administrator it asks whether the account has an
        # authenticator enabled (FR-ACC-11). Read only, and on user pools in
        # this account and region: naming this pool would make the pool and
        # its own trigger depend on each other.
        self.pre_token.add_to_role_policy(
            iam.PolicyStatement(
                actions=["cognito-idp:AdminGetUser"],
                resources=[self.format_arn(service="cognito-idp", resource="userpool", resource_name="*")],
            )
        )
        self.user_pool.add_trigger(
            cognito.UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG,
            self.pre_token,
            lambda_version=cognito.LambdaVersion.V2_0,
        )

        # A patient registers with Cognito and confirms their email, which
        # leaves an account in the pool and nothing in the table. The
        # pre-token trigger then has nothing to resolve and the authoriser
        # refuses the token, so this is what gives a confirmed patient the
        # person and patient profile their sign-in needs (FR-ACC-01).
        self.post_confirmation = service_function(
            self,
            "PostConfirmation",
            settings=settings,
            build_dir=build_dir,
            layer=layer,
            handler="atria.services.identity.post_confirmation.handler",
            description="Writes the person and patient profile for a newly confirmed patient",
            environment={
                "POWERTOOLS_SERVICE_NAME": "atria",
                "POWERTOOLS_LOG_LEVEL": "INFO",
                "ENVIRONMENT": settings.name,
                "MAIN_TABLE": data.main_table.table_name,
                "DEFAULT_TENANT_ID": settings.default_tenant_id,
            },
            timeout_seconds=10,
            # On the sign-in path, where every millisecond is one a person waits.
            memory_mb=512,
        )
        # This one writes, unlike the pre-token trigger: it creates the person
        # and the profile. It reads as well, to recognise a confirmation
        # Cognito has already delivered once.
        grant_table_write(data.main_table, self.post_confirmation)
        self.user_pool.add_trigger(
            cognito.UserPoolOperation.POST_CONFIRMATION,
            self.post_confirmation,
        )

        # Cognito's own emails, the codes and the invitation, written in the
        # same layout as every booking email (ADR 0020). It reads the person
        # record, when there is one, so the email greets them by their current
        # name; it writes nothing.
        self.custom_message = service_function(
            self,
            "CustomMessage",
            settings=settings,
            build_dir=build_dir,
            layer=layer,
            handler="atria.services.identity.custom_message.handler",
            description="Writes Cognito's code and invitation emails in Atria's look",
            environment={
                "POWERTOOLS_SERVICE_NAME": "atria",
                "POWERTOOLS_LOG_LEVEL": "INFO",
                "ENVIRONMENT": settings.name,
                "APP_URL": settings.app_url,
                "MAIN_TABLE": data.main_table.table_name,
            },
            timeout_seconds=5,
            # On the sign-in path, where every millisecond is one a person waits.
            memory_mb=512,
        )
        data.main_table.grant_read_data(self.custom_message)
        self.user_pool.add_trigger(
            cognito.UserPoolOperation.CUSTOM_MESSAGE,
            self.custom_message,
        )

        # Staff sign-ins in the audit log, the failed ones too (ADR 0037).
        # CloudTrail already records every call to Cognito, with the password,
        # the codes and the tokens hidden, and EventBridge passes those records
        # on at no charge. The rule lets through only the end of an attempt:
        # an error, or the tokens. Nothing here is on the sign-in's path.
        self.sign_in_log = service_function(
            self,
            "SignInLog",
            settings=settings,
            build_dir=build_dir,
            layer=layer,
            handler="atria.services.audit.sign_ins.handler",
            description="Writes staff sign-ins, and the ones that failed, into the audit log",
            environment={
                "POWERTOOLS_SERVICE_NAME": "atria",
                "POWERTOOLS_LOG_LEVEL": "INFO",
                "ENVIRONMENT": settings.name,
                "MAIN_TABLE": data.main_table.table_name,
                "DEFAULT_TENANT_ID": settings.default_tenant_id,
                "STAFF_CLIENT_IDS": ",".join(
                    [
                        self.staff_client.user_pool_client_id,
                        self.admin_client.user_pool_client_id,
                    ]
                ),
            },
            timeout_seconds=30,
            memory_mb=256,
        )
        # It finds whose account it was, adds entries, and can do nothing else.
        data.main_table.grant_read_data(self.sign_in_log)
        grant_audit_write(data.main_table, self.sign_in_log)
        self.sign_in_failures = sqs.Queue(
            self,
            "SignInFailures",
            queue_name=f"{settings.prefix}-sign-in-failures",
            encryption=sqs.QueueEncryption.SQS_MANAGED,
            retention_period=Duration.days(14),
            enforce_ssl=True,
        )
        clients = [self.patient_client, self.staff_client, self.admin_client]
        events.Rule(
            self,
            "SignIns",
            description="How each sign-in ended, into the audit log when it was a colleague's",
            event_pattern=events.EventPattern(
                source=["aws.cognito-idp"],
                detail_type=["AWS API Call via CloudTrail"],
                detail={
                    "eventName": SIGN_IN_CALLS,
                    # A colleague may sign in through the patients' page too.
                    "requestParameters": {"clientId": [c.user_pool_client_id for c in clients]},
                    "$or": [
                        {"errorCode": [{"exists": True}]},
                        {"responseElements": {"authenticationResult": {"accessToken": [{"exists": True}]}}},
                    ],
                },
            ),
            targets=[
                targets.LambdaFunction(
                    self.sign_in_log,
                    retry_attempts=4,
                    max_event_age=Duration.hours(2),
                    dead_letter_queue=self.sign_in_failures,
                )
            ],
        )
