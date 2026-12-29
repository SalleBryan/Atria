"""Environment configuration for the CDK application.

One development environment for now, in us-east-1 (Atria Rev B: development in
us-east-1 only). Everything that differs between environments lives here, so a
stack never reads os.environ directly.
"""

from __future__ import annotations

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

    # Warn when the account's SMS spend this month passes this (AWS/SNS).
    sms_spend_alarm_usd: float = 5

    trail_retention_days: int = 365
    """How long CloudTrail's record of control-plane actions is kept."""

    log_retention: str = "ONE_MONTH"
    """A member name of aws_logs.RetentionDays, such as ONE_MONTH or ONE_YEAR."""

    removal_protection: bool = False
    """Development tables and pools are destroyed with the stack. Set for production."""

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
    budget_alert_emails=("bryanjakevita@gmail.com",),
    # The one identity verified in the development account. SES is in the
    # sandbox there, so recipients are verified addresses and the mailbox
    # simulator, which is what the acceptance test uses.
    notice_sender="bryanjakevita@gmail.com",
    admin_password_auth=True,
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


def get(name: str) -> Environment:
    if name not in ENVIRONMENTS:
        known = ", ".join(sorted(ENVIRONMENTS))
        raise KeyError(f"unknown environment {name!r}. Known: {known}")
    return ENVIRONMENTS[name]
