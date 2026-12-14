# `infrastructure/` — the image CDN, as code

The private S3 bucket and the CloudFront distribution that serve Pinsplash's
images. CDK v2, TypeScript, deployed as CloudFormation.

**Nothing here has been deployed.** No AWS resource exists for this stack. The
deployment commands live in the deployment guide as text and are run by hand at
M14, against a personal AWS account, after billing alerts are in place.

## Commands

```bash
pnpm install          # separate from the app's install, on purpose
pnpm typecheck
pnpm test             # 43 assertions against the synthesised template
pnpm synth            # works with no AWS credentials configured
pnpm diff             # needs credentials; compares against a deployed stack
```

From the repository root, `pnpm check` runs `infra:typecheck`, `infra:test` and
`infra:synth` after the app's own checks.

## Why this is a separate package

`aws-cdk-lib` is very large, and the Next.js app must never see it. When the
app's `tsconfig.json` still included this directory, the app's typecheck pulled
in **2 708 files** of CDK types. The root `tsconfig.json` now excludes
`infrastructure`, and this package has its own `package.json`, lockfile and
`tsconfig.json`. The cost is a second install; the benefit is that the app's
build cannot grow a dependency on infrastructure code.

## What the stack contains

| Resource                                 | Why                                                                                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `AWS::S3::Bucket`                        | Private: Block Public Access on all four settings, ACLs disabled entirely, SSE-S3, HTTPS enforced, `RETAIN` on delete              |
| `AWS::S3::BucketPolicy`                  | Denies plain HTTP; grants `s3:GetObject` to **this** distribution only, via an `AWS:SourceArn` condition                           |
| `AWS::CloudFront::OriginAccessControl`   | How CloudFront authenticates to a private bucket. Not the legacy OAI, which cannot express that condition                          |
| `AWS::CloudFront::Distribution`          | Redirect-to-HTTPS, `GET`/`HEAD` only, compression, its own `*.cloudfront.net` domain                                               |
| `AWS::CloudFront::CachePolicy`           | Forwards nothing — no cookies, headers or query strings — and caches for a year                                                    |
| `AWS::CloudFront::ResponseHeadersPolicy` | `X-Content-Type-Options: nosniff` at the edge as well as on the object                                                             |
| `AWS::IAM::ManagedPolicy`                | Least privilege for the app: `PutObject`, `GetObject`, `DeleteObject` on two prefixes. Attached to nothing — that is a manual step |

Two prefixes, and they are an IAM boundary rather than a filing convention:

- `pending/` — a presigned upload lands here. The completion route claims it
  within seconds, then deletes it. A lifecycle rule expires the prefix after a
  day, which is what stands in for an event-driven Lambda when a reader
  abandons an upload.
- `images/` — the finished variant ladder, keyed by content hash, cached for a
  year as `immutable`.

## This stack is pinned to `us-east-1`, in code

Two services force it:

- **CloudFront publishes its metrics only to `us-east-1`.** An alarm created
  elsewhere watches a metric that does not exist there — it never fires and
  reports nothing wrong.
- **WAF's `CLOUDFRONT` scope exists only in `us-east-1`**, so the optional rate
  limit cannot be created elsewhere at all.

`REQUIRED_REGION` in `lib/image-storage-stack.ts` sets it, and the stack applies
it to itself rather than relying on `bin/app.ts` — a pin in the entry point is
bypassed by anything that constructs the stack directly, which the tests do.

**The account is deliberately left open**, so `pnpm synth` still needs no
credentials and the template deploys to any account. Only the region is fixed.

For this workload the bucket's region barely matters anyway: CloudFront is global
and caches for a year, so origin latency is paid once per edge per year.

## Two prefixes, and only one of them is servable

`images/` is reachable through CloudFront. **`pending/` is not** — an explicit
`Deny` on the bucket policy blocks it, because `withOriginAccessControl` grants
CloudFront read on `<bucket>/*` and `pending/` holds uploads no server has
verified yet. The `Deny` matters twice: those objects should not be publicly
fetchable, and the cache policy's one-year `minTtl` would keep the edge serving
one long after the `pending/` lifecycle rule deleted it from S3. **Deleting from
S3 does not evict CloudFront.**

## Re-encoding the ladder does not need an invalidation

**This section said the opposite until M12, and the caveat it described is
gone.** The key's hash covers everything the output is a function of — the source
bytes, the row's `width` and `height`, and `LADDER_VERSION` in
`scripts/lib/ladder.ts`. So "different bytes are a different URL" holds without
qualification, and nothing ever overwrites an object served `max-age=31536000,
immutable`.

Two consequences for whoever runs this:

- **Changing `sharp` settings means bumping `LADDER_VERSION`**, not running an
  invalidation. New settings land on new keys; the old objects stop being
  referenced. Forgetting the bump is the failure mode, and it is a loud one —
  the republished bytes go to the same keys and the old variants keep being
  served, exactly as before.
- **A corrected artwork is republished, not overwritten.** `pnpm db:ingest` nulls
  `cdn_key` when a row's `width` or `height` changes (see
  `scripts/lib/ingest-columns.ts`), because the ladder's rung heights are
  computed from both. The publish script then rebuilds under a new prefix.

### Orphaned objects

Anything that changes the hash leaves the previous eight objects behind with
nothing pointing at them. **No lifecycle rule reaps them.** The bucket has an
abort rule for incomplete multipart uploads and an expiry on `pending/`;
`images/` has none, deliberately — a published object has to live, and age alone
cannot tell an orphan from a popular artwork.

Clear them by listing the prefix and subtracting what the database still
references:

```bash
# Every published prefix the database points at.
psql "$DATABASE_URL" -At -c \
  'SELECT "cdn_key" FROM pinsplash.photos WHERE "cdn_key" IS NOT NULL' \
  | sort > /tmp/referenced.txt

# Every prefix in the bucket.
aws s3 ls "s3://$S3_IMAGE_BUCKET_NAME/images/" \
  | awk '{print "images/" $2}' | tr -d / | sed 's|^|images/|' \
  | sort > /tmp/present.txt

# The difference is the orphans. READ IT BEFORE DELETING ANYTHING.
comm -13 /tmp/referenced.txt /tmp/present.txt
```

Delete only after reading that list, and only with the database reachable — an
empty `referenced.txt` from a failed query would otherwise name the whole library
as orphaned. At eight objects per _changed_ artwork this is a slow leak rather
than a bill, so there is no hurry and no reason to automate it against live
data.

## What costs money

|                          | Cost                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| S3 storage               | ~1.5 GB for the published library — cents per month                                                          |
| S3 requests              | Near zero after warm-up; a year-long `immutable` TTL means an object is fetched about once per edge per year |
| S3 → CloudFront transfer | Free                                                                                                         |
| CloudFront delivery      | The flat-rate plan's business — see below                                                                    |
| CloudWatch alarms        | 2, within the 10-per-month free allowance                                                                    |
| SNS email                | Free at this volume (allowance is 1 000 notifications/month)                                                 |
| **WAF**                  | **$5/month web ACL + $1/month per rule + $0.60/million requests ≈ $6/month**                                 |
| CDK bootstrap            | A staging bucket and an ECR repository, per account per region, a few cents                                  |

**As configured, this stack's standing cost is cents a month**: S3 storage for
~1.5 GB, and nothing else. Verify every figure against the current pricing pages
before deploying; these are orders of magnitude, not quotes.

**10 M requests a month is the binding limit, not 1 TB.** At 25–45 KB per
variant, 10 M requests delivers 250–450 GB, so the request count runs out two to
four times sooner than the bytes. In this project's units that allowance is about
**250 000 feed views** (40 tiles each) or **3 900 complete passes** through all
2 582 artworks — per month.

## Deploy order, and why it is an order

The budget is **in the stack**, so it exists from the first `cdk deploy` rather
than being a step someone remembers afterwards. But a notification nobody
receives is not a guard, so the sequence matters:

1. `npx cdk deploy --profile personal --context alarmEmail=you@example.com`
   — creates an empty private bucket, a distribution serving nothing, the three
   alarms, the budget, and an SNS subscription. **Costs essentially nothing yet.**
2. **Confirm the SNS subscription email.** AWS sends a confirmation link and the
   subscription is inert until it is clicked. Until then every alarm and every
   budget notification goes nowhere.
3. Select the CloudFront pricing plan in the console (see below), and read what
   it does at its limit.
4. **Only now** run the publish script and upload ~20 000 objects.

Doing step 4 before step 2 is the one ordering that can actually hurt: content
being served with no working alert path.

## The two instruments, and why both

|                       | Sees                                         | Latency         | Catches                                                                                  |
| --------------------- | -------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------- |
| **CloudWatch alarms** | CloudFront request and byte counts, 4xx rate | Minutes         | Something strange happening _now_                                                        |
| **AWS Budget**        | The account's whole bill                     | Up to ~24 hours | This month heading somewhere expensive, including from resources unrelated to this stack |

They answer different questions, which is why the budget being account-wide and
unfiltered is deliberate: the alarms already cover this stack specifically.

**Neither one caps anything.** Nothing in AWS hard-limits spend. Both send email;
acting is manual, and the runbook below is what to do.

## Runbook: the image bill is running away

The alarms detect; **nothing in this stack prevents.** The brake is manual, and
deliberately so — an automatic one would take every image offline on a false
positive, and there are no real traffic numbers yet to tune against.

When `requests-spike` or `bytes-spike` fires:

1. **Look before acting.** CloudFront console → the distribution → Monitoring.
   One client or many? If it is one IP, `--context waf=true` and redeploy is the
   targeted answer. If it is thousands, a rate limit will not help.
2. **Check it is real traffic and not a bug.** A spike with a high 4xx rate is
   usually a broken `srcset` retrying, not an attacker — see the error alarm.
3. **The brake: disable the distribution.** CloudFront console → the distribution
   → Disable. Takes a few minutes to propagate globally and stops delivery cost
   dead. Images break everywhere; pages, search and data keep working, because
   they come from Vercel.
4. **The softer brake**: the app falls back to the museum's IIIF server whenever
   `cdn_key` is null, so clearing `cdn_key` degrades images instead of breaking
   them. Use it sparingly — it moves your traffic onto a free public API that
   asks for throttled requests, which is a transfer rather than a fix.
5. **Re-enable** once the cause is understood. Nothing was deleted; the objects
   and the cache survive a disable.

**What `cdk destroy` does not do:** the bucket is `RETAIN`, so destroying the
stack leaves it and every object behind — and you keep paying that storage. That
is intentional (losing the published library is worse), but it means "tear it all
down" is two steps, the second by hand.

## The CloudFront flat-rate Free Plan

**Measured against `aws-cdk-lib@2.278.0`: it cannot be configured in CDK or
CloudFormation.** There is no pricing-plan property on `CfnDistribution`, and
`PriceClass` is a different, older thing — it limits which edge locations serve a
distribution, not which billing model applies.

So the plan is selected by hand in the CloudFront console, and the deployment
guide says so. No property was invented to paper over the gap, and no paid plan
is silently accepted. Worth re-checking on a CDK upgrade.

## Design notes worth reading before changing anything

- The stack takes **no `env`**, so every account- and region-specific value is a
  CloudFormation pseudo-parameter resolved at deploy time. That is what makes
  `pnpm synth` work with no credentials, and it is asserted by a test.
- There is **no `fromLookup`** anywhere, for the same reason. If
  `cdk.context.json` ever appears, something started reading a live account.
- `priceClass` is `PRICE_CLASS_100` — North America, Europe and Israel. A cost
  decision, and a one-word change if the audience is wider.
