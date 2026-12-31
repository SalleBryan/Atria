"""Environment configuration for the CDK application.

Development is in us-east-1 and holds synthetic data only (NFR-CMP-04).
Staging and production are defined here and deployed from a tagged release
after somebody approves it (NFR-MNT-04, ADR 0047). All three share one account
and one region (ADR 0048). What only the owner can say of those two, such as
the site's address, is never written in this repository: it is read from the
variables in OWNER_VALUES, and a missing one stops the synthesis by name.

Everything that differs between environments lives here, so a stack never
reads os.environ directly.
"""

from __future__ import annotations

import os
import re
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field

DEV_ACCOUNT = "340752829171"


@dataclass(frozen=True, slots=True)
class Environment:
    """One deployment target."""

    name: str
    account: str
    region: str

    # Cost guard. The budget is deliberately small: development is synthetic
    # data and a handful of requests, so anything larger means a mistake.
    monthly_budget_usd: int = 25
    budget_alert_emails: tuple[str, ...] = ()

    budget_tag: str = "Environment"
    """The tag whose spending the budget counts, as the account holds other things too.

    It reads zero until somebody activates that tag in Billing.
    """

    holds_account_settings: bool = False
    """Whether this environment makes what an account can hold only once (ADR 0048).

    GitHub's sign-in, and where SNS writes what became of each text. One
    environment makes them, they outlive its stacks, and the others use them.
    """

    sms_reports: bool = False
    """Whether this environment reads what SNS writes of every text the account sends.

    The lines carry phone numbers and do not say which environment sent the
    text. CloudWatch allows two readers of a log at most.
    """

    bootstrap_qualifier: str = "hnb659fds"
    """Which `cdk bootstrap` deploys it. The default is CDK's own, shared by the account.

    Staging and production have one each, so a role that may deploy one
    environment cannot deploy another.
    """

    sms_provider: str = "sns"
    """The gateway that carries texts: "sns" or "smspro" (ADR 0024).

    SMSPRO needs its secret (smspro_secret_name) made by hand first, holding
    apiKey and webhookSecret; the runbook has the steps. The daily budget is
    each hospital's own setting, not the deployment's.
    """

    phone_codes: bool = False
    """Whether codes that confirm a mobile number are texted (ADR 0043).

    Off, no code is sent and the account does not offer one. On, each code is a
    real text; how many is each hospital's own setting.
    """

    calls_per_minute: int = 300
    writes_per_minute: int = 90
    """What one person may ask of the API in a minute, and how much of it may change
    something (NFR-SEC-05). A desk at its busiest makes about 60 requests a minute; a
    list being imported is the most that changes, one row after another.
    """

    # Warn when SMS spend this month passes this (AWS/SNS). It is counted for
    # the whole account, so None where another environment already watches.
    sms_spend_alarm_usd: float | None = 5

    trail: bool = True
    """Whether it keeps a CloudTrail of its own.

    Each one records the whole account and each after the first is billed, so
    staging relies on the other two (ADR 0048).
    """

    trail_retention_days: int = 365
    """How long CloudTrail's record of control-plane actions is kept."""

    log_retention: str = "ONE_MONTH"
    """A member name of aws_logs.RetentionDays, such as ONE_MONTH or ONE_YEAR."""

    removal_protection: bool = False
    """Keep the tables, keys and accounts whatever happens to their stack.

    Set for staging and production, where nobody can delete a stack, a table or
    the user pool without first taking the protection off by hand. Development's
    are destroyed with the stack.
    """

    api_firewall: bool = False
    """Put AWS WAF in front of the API (NFR-SEC-08: production only)."""

    requests_per_address: int = 10_000
    """What one network address may ask of the API in five minutes, where the firewall is on.

    A whole hospital shares one address: a dozen desks at their busiest and two
    hundred patients watching their place in the queue make about 5,600 (ADR 0047).
    """

    requests_a_second: int = 100
    """What the whole API takes, steadily, before it refuses the rest with a 429.

    It bounds what a flood of requests can cost: about 55 USD a day at 100.
    """

    requests_at_once: int = 200
    """How far a short spike may go above the steady rate."""

    functions_at_once_alarm: int = 50
    """Say so within five minutes when the account runs this many functions together.

    A budget hears of a runaway hours later. The most seen by December 2026 was 10.
    """

    copies_per_function: int | None = None
    """The most copies of any one function that may run together, or None for no cap.

    One function going wrong then cannot take the whole account's allowance.
    None until AWS raises the account's limit from 10: it keeps 100 for
    functions without a cap, so with less than that a cap fails the deployment.
    """

    default_tenant_id: str = "t-cm-001"
    """The tenant a self-registering patient joins.

    Phase 1 is one pilot clinic, and a patient signing themselves up has no
    way to name a tenant that could be trusted: taking it from the request
    would let anyone join any clinic. Choosing a tenant at sign-up is a Phase 2
    concern, and it arrives with the second tenant, not before.
    """

    notice_sender: str = ""

    @property
    def vapid_parameter(self) -> str:
        """The SSM SecureString holding the Web Push VAPID private key (PEM).

        Made once per environment with tools/vapid.py; CloudFormation cannot
        create a SecureString, and the key must not change between deploys or
        every browser's subscription stops working.
        """
        return f"/{self.prefix}/vapid-private-key"

    """The verified SES identity every notice is sent from.

    SES refuses an unverified sender, and the account is in the sandbox, so in
    development this is the one address that has been verified by hand. An
    empty value fails every send at runtime rather than sending from something
    that would bounce.
    """

    app_url: str = ""
    """The web client's public origin, such as https://app.example.

    Every email links into it and shows the brand mark it serves
    (/email/atria-mark.png, ADR 0020). Empty until the site is hosted, and
    then emails carry the wordmark alone and no button: a link to a
    development server on someone's laptop is not one to put in an inbox.
    """

    admin_password_auth: bool = False
    """Allow ADMIN_USER_PASSWORD_AUTH on the staff client.

    Development only, so a script can sign in without implementing SRP. It
    lets anyone holding AWS credentials sign in as any user, which is why it
    stays off everywhere else.
    """

    fapshi_sandbox: bool = False
    """Expose the synthetic Fapshi test on the development admin console."""

    fapshi_live: bool = False
    """Opt in after Fapshi activates the production collections service."""

    payment_check_minutes: tuple[int, ...] = (10, 60, 24 * 60)
    """How long to wait before each check of a payment Fapshi has not answered for.

    Each payment has its own, and the first finds nearly all of them settled.
    After the last, the payment goes on the desk's list (ADR 0035).
    """

    auth_domain_prefix: str = ""
    """The Cognito sign-in domain, <prefix>.auth.<region>.amazoncognito.com.

    Google returns a patient here, so the same address is registered as the
    redirect URI on the Google OAuth client. Empty means no hosted domain and
    no federated sign-in.
    """

    accounts_email_from_sender: bool = False
    """Send Cognito's codes and invitations from notice_sender, through SES.

    Without it Cognito sends them itself, 50 a day at most for the account.
    The sender must be verified in SES before the identity stack is deployed.
    """

    web_domain: str = ""
    """The address people open the web client at, without https://.

    A domain of the owner's is attached to the site. An amplifyapp.com address
    is the site's own already and is only linked to.
    """

    web_stage: str = "DEVELOPMENT"
    """What Amplify calls the site's stage: DEVELOPMENT, BETA or PRODUCTION."""

    google_secret_name: str = ""
    """The Secrets Manager secret holding the Google OAuth client, as JSON
    with clientId and clientSecret (FR-ACC-02, BR-10). Resolved by
    CloudFormation at deploy time, so neither value is ever in a template or
    in this repository. Empty means Google sign-in is off.
    """

    oauth_callback_urls: tuple[str, ...] = ()
    """Where the patient client may be sent back to after a hosted sign-in."""

    oauth_logout_urls: tuple[str, ...] = ()

    github_repository: str = ""
    """owner/name of the repository that may deploy (BR-11)."""

    github_subject: str = ""
    """How GitHub names that repository in its OpenID Connect tokens.

    This repository uses GitHub's immutable subject, owner and repository by
    their numeric IDs, so a rename or a new repository reusing the name can
    never match. `gh api repos/OWNER/REPO/actions/oidc/customization/sub`
    prints it as sub_claim_prefix.
    """

    tags: dict[str, str] = field(default_factory=dict)

    @property
    def prefix(self) -> str:
        """Prefix for every resource name, so two environments can share an account."""
        return f"atria-{self.name}"

    @property
    def payment_sandbox_enabled(self) -> bool:
        return self.name == "dev" and self.fapshi_sandbox

    @property
    def fapshi_payments_enabled(self) -> bool:
        return self.payment_sandbox_enabled or (self.name == "production" and self.fapshi_live)

    @property
    def fapshi_host(self) -> str:
        """Fapshi's environment for this deployment, as the SMS sender is chosen per environment."""
        return "live.fapshi.com" if self.name == "production" else "sandbox.fapshi.com"

    @property
    def smspro_enabled(self) -> bool:
        return self.sms_provider == "smspro"

    @property
    def smspro_secret_name(self) -> str:
        return f"atria/{self.name}/smspro"

    def stack_name(self, stack: str) -> str:
        return f"{self.prefix}-{stack}"


DEV = Environment(
    name="dev",
    account=DEV_ACCOUNT,
    region="us-east-1",
    # Active in Billing already. It counts all of Atria: the runbook says when to change it.
    budget_tag="Project",
    holds_account_settings=True,
    sms_reports=True,
    budget_alert_emails=("bryanjakevita@gmail.com",),
    # The one identity verified in the development account. SES is in the
    # sandbox there, so recipients are verified addresses and the mailbox
    # simulator, which is what the acceptance test uses.
    notice_sender="bryanjakevita@gmail.com",
    admin_password_auth=True,
    # Synthetic data and a few people: a fifth of what production takes.
    requests_a_second=20,
    requests_at_once=60,
    fapshi_sandbox=True,
    auth_domain_prefix="atria-dev-cm",
    google_secret_name="atria/dev/google-oauth",  # noqa: S106  the name of a secret, not one
    # The hosted site (atria-dev-web, Amplify) and the development server.
    app_url="https://main.dym1ejjx8bhtw.amplifyapp.com",
    oauth_callback_urls=(
        "https://main.dym1ejjx8bhtw.amplifyapp.com/auth/callback",
        "http://localhost:5173/auth/callback",
        # The Flutter app's Google sign-in returns here (app/lib/auth/google.dart).
        "atria://auth/callback",
    ),
    oauth_logout_urls=(
        "https://main.dym1ejjx8bhtw.amplifyapp.com/",
        "http://localhost:5173/",
        "atria://auth/signout",
    ),
    github_repository="SalleBryan/Atria",
    github_subject="repo:SalleBryan@111648793/Atria@1365951066",
    tags={
        "Project": "Atria",
        "Environment": "dev",
        "Revision": "RevB",
        "DataClassification": "synthetic",
    },
)

ENVIRONMENTS: dict[str, Environment] = {DEV.name: DEV}


# ------------------------------------------------------- staging and production
class SetupError(ValueError):
    """What the owner still has to say before this environment can be synthesised."""


@dataclass(frozen=True, slots=True)
class OwnerValue:
    """One thing only the owner can say of an environment."""

    variable: str
    meaning: str
    shape: re.Pattern[str]


_EMAIL = r"[^@\s,]+@[^@\s,]+\.[^@\s,]+"
ALERTS = OwnerValue(
    "ATRIA_ALERT_EMAILS",
    "who hears of alarms and spending, separated by commas",
    re.compile(rf"{_EMAIL}(\s*,\s*{_EMAIL})*"),
)
SENDER = OwnerValue(
    "ATRIA_NOTICE_SENDER", "the address emails are sent from, verified in SES", re.compile(_EMAIL)
)
DOMAIN = OwnerValue(
    "ATRIA_WEB_DOMAIN",
    "the site's address without https://, such as app.example.com",
    re.compile(r"[a-z0-9-]+(\.[a-z0-9-]+)+"),
)
OWNER_VALUES = (ALERTS, SENDER, DOMAIN)

# Staging can do without: its site has an amplifyapp.com address from the first
# deployment on. Emails carry no link until one is given.
OPTIONAL = {"staging": (DOMAIN,), "production": ()}


def _owner_values(name: str, given: Mapping[str, str]) -> dict[OwnerValue, str]:
    """What the owner said, or everything that is missing or misshapen, in one message.

    A value is never repeated in the message: deployment logs are public.
    """
    found = {value: given.get(value.variable, "").strip() for value in OWNER_VALUES}
    problems = []
    for value, text in found.items():
        if not text:
            if value not in OPTIONAL[name]:
                problems.append(f"{value.variable} is not set: {value.meaning}")
        elif not value.shape.fullmatch(text):
            problems.append(f"{value.variable} does not look right: {value.meaning}")
    if problems:
        raise SetupError(
            f"{name} is not set up yet, and nothing was changed.\n"
            + "".join(f"  - {problem}\n" for problem in problems)
            + "The runbook 'Staging and production' says where each one comes from."
        )
    return found


def _released(name: str, given: Mapping[str, str], **differences: object) -> Environment:
    """What staging and production share, so that staging is a rehearsal of production."""
    owner = _owner_values(name, given)
    site = owner[DOMAIN]
    settings: dict[str, object] = {
        "name": name,
        "account": DEV.account,
        "region": DEV.region,
        "budget_alert_emails": tuple(email.strip() for email in owner[ALERTS].split(",")),
        "removal_protection": True,
        "notice_sender": owner[SENDER],
        "accounts_email_from_sender": True,
        "auth_domain_prefix": f"atria-{name}-cm",
        "google_secret_name": f"atria/{name}/google-oauth",
        "web_domain": site,
        "app_url": f"https://{site}" if site else "",
        "oauth_callback_urls": (
            *([f"https://{site}/auth/callback"] if site else []),
            "atria://auth/callback",
        ),
        "oauth_logout_urls": (*([f"https://{site}/"] if site else []), "atria://auth/signout"),
        "github_repository": DEV.github_repository,
        "github_subject": DEV.github_subject,
        **differences,
    }
    return Environment(**settings)  # type: ignore[arg-type]


def _tags(name: str, data: str) -> dict[str, str]:
    return {**DEV.tags, "Environment": name, "DataClassification": data}


def _staging(given: Mapping[str, str]) -> Environment:
    """Production's rehearsal, on synthetic data only."""
    return _released(
        "staging",
        given,
        web_stage="BETA",
        bootstrap_qualifier="atriastag",
        # The other two already watch the account: its texts, what they cost, and who did what.
        sms_spend_alarm_usd=None,
        trail=False,
        tags=_tags("staging", "synthetic"),
    )


def _production(given: Mapping[str, str]) -> Environment:
    """The one environment that may ever hold a patient's data, once it is authorised (NFR-CMP-01)."""
    return _released(
        "production",
        given,
        web_stage="PRODUCTION",
        bootstrap_qualifier="atriaprod",
        sms_reports=True,
        api_firewall=True,
        # The authority's yearly security report is made from these (NFR-CMP-03).
        log_retention="ONE_YEAR",
        trail_retention_days=730,
        monthly_budget_usd=100,
        sms_spend_alarm_usd=50,
        tags=_tags("production", "sensitive-personal"),
    )


RELEASED: dict[str, Callable[[Mapping[str, str]], Environment]] = {
    "staging": _staging,
    "production": _production,
}


def get(name: str, given: Mapping[str, str] | None = None) -> Environment:
    """The environment by name. Staging and production need the owner's values, from os.environ."""
    if name in ENVIRONMENTS:
        return ENVIRONMENTS[name]
    if name in RELEASED:
        return RELEASED[name](os.environ if given is None else given)
    known = ", ".join(sorted([*ENVIRONMENTS, *RELEASED]))
    raise KeyError(f"unknown environment {name!r}. Known: {known}")


if __name__ == "__main__":  # python -m atria_infra.config staging
    try:
        chosen = get(sys.argv[1])
    except SetupError as missing:
        sys.exit(str(missing))
    print(f"{chosen.name} is set up, in {chosen.region}")
