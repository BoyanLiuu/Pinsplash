import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as wafv2 from "aws-cdk-lib/aws-wafv2";
import type { Construct } from "constructs";

/**
 * The two prefixes, exported so the application and the tests name the same
 * strings.
 *
 * **They are the IAM boundary, not a filing convention.** The policy above
 * grants writes to `pending/` and `images/` and nothing else, so an object
 * written anywhere else in the bucket is refused — which is what makes a
 * server-generated key worth insisting on. `ARCHITECTURE` §6.4 carries the key
 * shape.
 */
export const PENDING_PREFIX = "pending/";
export const IMAGES_PREFIX = "images/";

/**
 * Where Pinsplash's image bytes live, and how they reach a browser (M11).
 *
 * **One private bucket, one CloudFront distribution, and no public path between
 * them and the internet except through CloudFront.** That sentence is the whole
 * design, and every property below exists to make it true rather than merely
 * intended.
 *
 * **Nothing here is deployed.** This milestone writes the stack and asserts it
 * against the synthesised template; `cdk deploy` and `cdk bootstrap` are M14's,
 * run by hand against a personal AWS account. `cdk synth` must therefore work
 * with no credentials at all, which is why this stack takes no `env` and calls
 * nothing that resolves against a live account — no `fromLookup`, no reading
 * `Stack.of(this).account` for a decision. A template that only synthesises on
 * its author's laptop is not infrastructure as code.
 *
 * ### Two prefixes, and why the bucket has two lifecycle rules
 *
 * - `pending/` — where a browser's presigned upload lands, before the server has
 *   verified it. Objects here are claimed within seconds by
 *   `/api/images/complete` (M11a), which then deletes them.
 * - `images/` — the finished variant ladder, keyed by content hash, served for a
 *   year as `immutable`.
 *
 * **`pending/` expires after a day, and that rule replaces a Lambda.** If a
 * reader closes the tab between the upload and the completion call, the object
 * is orphaned: nothing in the database points at it and nothing will ever claim
 * it. The alternative design was an S3 event notification triggering a Lambda
 * that builds the ladder whether or not the browser comes back — which is a
 * real advantage, and costs a function, a role, an event wiring and a `sharp`
 * layer. A lifecycle rule costs one property and cleans up the same mess.
 */
/**
 * **The region this stack can be deployed to, and it is not a preference.**
 *
 * - CloudFront publishes its metrics only to `us-east-1`, so an alarm created
 *   anywhere else watches a metric that does not exist there: it never fires and
 *   reports nothing wrong.
 * - WAF's `CLOUDFRONT` scope exists only in `us-east-1`, so the optional rate
 *   limit cannot be created elsewhere at all.
 *
 * **It lives in the stack rather than in `bin/app.ts`**, where a review found
 * it: the entry point is not the only way this class is constructed — the tests
 * construct it directly — so a pin there guarantees nothing about the class. The
 * constraint belongs with the resources that impose it.
 */
export const REQUIRED_REGION = "us-east-1";

export class ImageStorageStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    /**
     * The account is left open on purpose, so `cdk synth` needs no credentials
     * and the template deploys to any account. Only the region is fixed.
     */
    super(scope, id, {
      ...props,
      env: { ...props?.env, region: REQUIRED_REGION },
    });

    /**
     * Browser origins allowed to PUT through a presigned URL.
     *
     * **From context, not from code**, because a hardcoded production URL is the
     * kind of thing that silently keeps working in one environment and fails in
     * another. `cdk.json` carries the development default; the deployment guide
     * passes the real one with `--context appOrigins=https://…`.
     *
     * CORS matters here even though the bucket is private: a presigned upload is
     * a cross-origin request from the reader's browser straight to S3, so S3
     * itself has to allow the app's origin. **Delivery needs no CORS at all** —
     * an `<img>` is not a cross-origin fetch — so only the upload methods appear
     * below.
     */
    /**
     * Numeric context, validated rather than coerced.
     *
     * **`Number("")` is `0` and `Number("x")` is `NaN`**, and a review found both
     * reaching the template: a threshold of `0` alarms on every data point, and
     * `NaN` synthesises as `null`, which CloudFormation rejects at deploy time
     * rather than at synth. `wafMode` was already validated; these were not.
     */
    const numberContext = (key: string, fallback: number): number => {
      const raw = this.node.tryGetContext(key);
      if (raw === undefined || raw === null || raw === "") return fallback;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(
          `context "${key}" must be a positive number, got ${JSON.stringify(raw)}`,
        );
      }
      return parsed;
    };

    const appOrigins = String(
      this.node.tryGetContext("appOrigins") ?? "http://localhost:3031",
    )
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);

    const bucket = new s3.Bucket(this, "ImageBucket", {
      /**
       * **No `bucketName`.** CloudFormation generates one from the stack and
       * logical id, which keeps an account-specific string out of the
       * repository and means this stack can be deployed twice without a name
       * collision. The generated name is a stack output, and the app reads it
       * from its environment.
       */

      /**
       * **All four Block Public Access settings.** `BLOCK_ALL` is not one
       * switch: it blocks public ACLs, ignores public ACLs, blocks public bucket
       * policies, and restricts public buckets. The first pair handles ACLs that
       * already exist, the second pair handles ones added later — which is the
       * half people miss, because a bucket that is private today can be made
       * public tomorrow by anyone with `PutBucketPolicy`.
       */
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,

      /**
       * **ACLs are off entirely, which is stronger than blocking public ones.**
       * `BUCKET_OWNER_ENFORCED` makes S3 reject every request that carries an
       * ACL header, so object ownership cannot be handed to another account and
       * per-object permissions stop existing as a concept. The bucket policy
       * becomes the only way to grant access, which is the only way worth
       * auditing.
       */
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,

      /**
       * **SSE-S3, not SSE-KMS.** S3-managed keys encrypt at rest with no key to
       * administer and no per-request KMS charge. KMS would add an audit trail
       * per decrypt and a cost per request on a workload whose entire point is
       * serving the same objects to everyone — and these are public-domain
       * artworks, so there is no secret to protect. The threat SSE-S3 addresses
       * is a physical disk leaving a datacentre, which is the one that applies.
       */
      encryption: s3.BucketEncryption.S3_MANAGED,

      /**
       * Adds a bucket policy statement denying every action when
       * `aws:SecureTransport` is false — so a plain-HTTP request is refused by
       * S3 rather than merely discouraged.
       */
      enforceSSL: true,

      /**
       * **`RETAIN`, so `cdk destroy` cannot delete the images.** This is the one
       * property whose absence is unrecoverable: a stack deletion with the
       * default `DESTROY` would take 2 582 published artworks and every reader's
       * upload with it. Removing the bucket is deliberately a second, manual
       * act — the deployment guide says how, and says why it is not automatic.
       */
      removalPolicy: RemovalPolicy.RETAIN,

      cors: [
        {
          allowedOrigins: appOrigins,
          /**
           * `PUT` and `POST` for the upload itself, `HEAD` so the browser can
           * check an object it just wrote. **No `GET`**: delivery goes through
           * CloudFront, and allowing `GET` here would describe a path that
           * Block Public Access refuses anyway.
           *
           * **This block is not what lets the browser read an image**, and
           * confusing the two cost M12 a review finding. S3's CORS rules govern
           * requests made *directly to S3*; with Origin Access Control the
           * browser never talks to S3, so a read's CORS comes from the
           * distribution's ResponseHeadersPolicy (`corsBehavior`, below).
           * Adding `GET` here would change nothing for a reader.
           */
          allowedMethods: [
            s3.HttpMethods.PUT,
            s3.HttpMethods.POST,
            s3.HttpMethods.HEAD,
          ],
          allowedHeaders: ["*"],
          exposedHeaders: ["ETag"],
          maxAge: 3000,
        },
      ],

      lifecycleRules: [
        {
          /**
           * **Abort incomplete multipart uploads after a day.** A failed
           * multipart upload leaves parts that are invisible in the console and
           * billed as storage for ever. This is the single most common way an S3
           * bill grows without anyone adding a file.
           */
          id: "abort-incomplete-multipart-uploads",
          abortIncompleteMultipartUploadAfter: Duration.days(1),
          enabled: true,
        },
        {
          /**
           * **Expire unclaimed uploads.** See the class docblock: this is what
           * stands in for an event-driven Lambda. A day is generous — the
           * completion call follows the upload by seconds — and the generosity
           * is deliberate, because expiring an object a slow client is still
           * writing would turn a retry into a permanent failure.
           */
          id: "expire-unclaimed-pending-uploads",
          prefix: PENDING_PREFIX,
          expiration: Duration.days(1),
          enabled: true,
        },
      ],
    });

    /**
     * **`pending/` is not servable through the distribution**, which a review
     * found it was.
     *
     * `S3BucketOrigin.withOriginAccessControl` writes a bucket policy granting
     * CloudFront `s3:GetObject` on `<bucket>/*` — every prefix, including the
     * one holding uploads that **no server has verified yet**. Two consequences,
     * and the second is the bad one: an unverified upload was publicly fetchable
     * by anyone who could guess its key; and because the cache policy's `minTtl`
     * is a year, the edge would keep serving it long after the `pending/`
     * lifecycle rule deleted the object from S3. Deleting from S3 does not evict
     * CloudFront.
     *
     * An explicit `Deny` rather than narrowing the generated `Allow`, because a
     * `Deny` cannot be widened by a later `Allow` — including one a future CDK
     * version writes. A request for `pending/…` through the distribution gets a
     * 403 from S3 and nothing is cached.
     */
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: "DenyPublicReadsOfUnverifiedUploads",
        effect: iam.Effect.DENY,
        principals: [new iam.ServicePrincipal("cloudfront.amazonaws.com")],
        actions: ["s3:GetObject"],
        resources: [bucket.arnForObjects(`${PENDING_PREFIX}*`)],
      }),
    );

    /**
     * The response headers every object leaves the edge with.
     *
     * **At the edge, not only on the object.** The upload and publish paths both
     * set `Content-Type` and `nosniff` on the object itself (N12), and this
     * policy sets them again on the way out. That is not redundancy for its own
     * sake: it means a single object written without the header — by a script
     * someone writes next year, or by a hand-run `aws s3 cp` — still cannot be
     * sniffed into executing as something else.
     *
     * `contentTypeOptions` is the only one that earns its place here. HSTS
     * belongs on a site, not an image CDN with no cookies and no login;
     * `frameOptions` would stop these images being embedded, which is the
     * opposite of what a public-domain library wants.
     */
    const responseHeaders = new cloudfront.ResponseHeadersPolicy(
      this,
      "ImageResponseHeaders",
      {
        securityHeadersBehavior: {
          contentTypeOptions: { override: true },
        },

        /**
         * **`Access-Control-Allow-Origin`, without which the Download control
         * breaks for every artwork we serve.**
         *
         * Found in M12's second review pass. `use-download.ts` saves a file by
         * `fetch`-ing it cross-origin and turning the response into a blob —
         * deliberately, because a cross-origin `<a download>` is ignored by
         * browsers and navigates instead. That read needs CORS. The museum's
         * server sends `access-control-allow-origin: *` (probed), so downloads
         * worked for the whole of phases 1 and 2; this distribution sent no
         * such header, so the moment an artwork is published its Download
         * button stops working. Already true for uploads, and M12 makes it the
         * entire library's path.
         *
         * **The bucket's own `cors` block does not cover this.** S3's CORS
         * rules apply to requests made *directly to S3*, and with Origin Access
         * Control the browser never talks to S3 — CloudFront fetches
         * server-side, and the browser's check is against CloudFront's response
         * headers. The two are easy to confuse, which is why the bucket rule
         * says "no GET" and was still not the reason GET had no CORS.
         *
         * **`*` rather than `appOrigins`, and that is a cache decision as much
         * as a security one.** These objects are public-domain artwork on a
         * public CDN: anyone can already fetch them with `curl`, so naming
         * origins withholds nothing. What it would cost is the cache — an
         * `Access-Control-Allow-Origin` that varies by request has to vary the
         * cache key by `Origin` too, or CloudFront serves one origin's header
         * to another from cache. That fragments every object into a copy per
         * origin and works directly against N4's 90 % hit-rate target. The
         * private bucket, the `pending/` deny and the presigned-POST conditions
         * are what protect writes; this header only describes reads that are
         * already public.
         */
        corsBehavior: {
          accessControlAllowOrigins: ["*"],
          accessControlAllowMethods: ["GET", "HEAD"],
          /**
           * `["*"]` rather than `[]`: CloudFormation rejects an empty item list
           * (`expected minimum item count: 1`, caught by `cdk synth`'s own
           * validation). A simple `GET` carries no headers needing preflight
           * anyway, so this describes a request shape the app never makes.
           */
          accessControlAllowHeaders: ["*"],
          accessControlAllowCredentials: false,
          originOverride: true,
        },
      },
    );

    /**
     * The cache policy, written out rather than taking the managed one.
     *
     * AWS's `CACHING_OPTIMIZED` would do exactly this and is one line. It is
     * written out because the knobs *are* the lesson: what a CDN caches on is
     * the whole difference between a cache that works and one that fragments
     * into a copy per visitor.
     *
     * **Nothing is forwarded, and nothing is a cache key.** No cookies, no query
     * strings, no headers. Each object's URL already names its width and format
     * — `images/<hash>/474.avif` — so there is nothing left for the cache to
     * vary on. Forwarding a single unnecessary header would split every object
     * into one cache entry per distinct value of it, and `Accept` would be the
     * tempting mistake: the museum's CDN varies on it, ours must not, because
     * `<picture>` makes the *browser* choose the format and each format is
     * already its own URL.
     *
     * The TTLs are a year because the keys contain a content hash of the source
     * artwork, so a different *image* is a different key.
     *
     * **A review narrowed that claim, and the narrowing matters.** The hash is of
     * the source, not of the encoded variant — so re-encoding the same artwork
     * with different `sharp` settings produces different bytes under the *same*
     * key, and a year-long `immutable` lifetime would serve the old ones. The
     * guarantee is "a new image is a new URL", not "our output can never
     * change". Re-encoding the ladder is therefore a deliberate act that needs
     * an invalidation, and the README's runbook says so. M12 owns the key shape
     * and could put the variant's own hash in it, which would restore the
     * stronger claim.
     */
    const cachePolicy = new cloudfront.CachePolicy(this, "ImageCachePolicy", {
      comment: "Immutable, content-hashed images: cache on the path alone",
      defaultTtl: Duration.days(365),
      maxTtl: Duration.days(365),
      minTtl: Duration.days(365),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      headerBehavior: cloudfront.CacheHeaderBehavior.none(),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
      /** Lets the edge store one compressed copy and serve it to clients that ask. */
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    });

    /**
     * The rate limit, which is the only thing here that actually *stops* a cost
     * rather than reporting one.
     *
     * **It is bought, not free: about $6 a month** — $5 for the web ACL, $1 for
     * this rule, plus $0.60 per million requests. That is a deliberate trade of
     * a small fixed cost against an unbounded variable one, agreed with Boyan on
     * 11 December. Everything else in this stack reduces or detects; this
     * throttles.
     *
     * **`CLOUDFRONT` scope exists only in `us-east-1`**, which is why this stack
     * must be deployed there — and that turns out to protect the alarms below,
     * because they watch CloudFront metrics, which CloudFront also publishes
     * only to `us-east-1`. An alarm pointed at a metric that does not exist in
     * its region never fires and reports nothing wrong; a WAF in the wrong
     * region **fails the deployment outright**. So the loud failure guards the
     * silent one: if this stack deploys at all, the alarms are in the right
     * place.
     *
     * **The threshold is high on purpose, and this is the easiest thing to get
     * wrong.** One feed page fetches about forty images, and infinite scroll
     * keeps going — so a single reader scrolling for a few minutes can make
     * several hundred requests from one IP. A limit tuned for a text site would
     * block real readers and look like a broken CDN. 20 000 per five minutes per
     * IP is roughly fifty times a heavy reader and still well under what a
     * scraper costs money at.
     */
    const rateLimitPerFiveMinutes = numberContext("rateLimitPer5Min", 20_000);

    /**
     * **`count` or `block`, from context, defaulting to `count`.**
     *
     * A rate rule that blocks on its first day is a rule whose threshold has
     * never been compared with real traffic. Deploying in `count` mode makes
     * WAF record what it *would* have blocked, visible in its CloudWatch
     * metrics, so the threshold can be checked against a week of real use
     * before it is allowed to refuse anybody. Switch with
     * `--context wafMode=block` once the numbers are known; the deployment
     * guide says when.
     */
    /**
     * **Off by default, and that is the decision rather than the fallback**
     * (11 December). The rate limit costs about $6 a month — $5 for the web ACL,
     * $1 for the rule — and the arithmetic went against it: leaving
     * CloudFront's free allowance needs roughly **250 000 feed views a month**,
     * and a per-IP limit misses the shape abuse actually takes, which is many
     * IPs each under any threshold. It also guards the cheap axis: delivery of a
     * finite 1.5 GB library cached for a year, while uploads — the axis that
     * could grow — are bounded in application code for nothing.
     *
     * The code stays, gated, because `--context waf=true` makes it a week-long
     * experiment rather than a standing charge: deploy it, read its count-mode
     * metrics, learn what it does, redeploy without it.
     */
    const wafEnabled =
      this.node.tryGetContext("waf") === true ||
      this.node.tryGetContext("waf") === "true";

    const wafMode = String(this.node.tryGetContext("wafMode") ?? "count");
    if (wafMode !== "count" && wafMode !== "block") {
      throw new Error(
        `wafMode context must be "count" or "block", got "${wafMode}"`,
      );
    }

    const webAcl = !wafEnabled
      ? undefined
      : new wafv2.CfnWebACL(this, "ImageWebAcl", {
          name: `${this.stackName}-images`,
          /**
           * **No parentheses.** CloudFormation validates a WebACL description
           * against `^[a-zA-Z0-9=:#@/\-,.][…\s]+[…]{1,256}$`, which excludes
           * `(` and `)` — so the original wording synthesised with a warning and
           * would have failed the deploy it exists for. Pre-existing from M11
           * and harmless only because the WAF is off by default; found while
           * `cdk synth` was being read for M12's CORS change.
           */
          description:
            "Per-IP rate limit in front of the image distribution - cost control",
          scope: "CLOUDFRONT",
          /** Nothing is blocked unless a rule says so. */
          defaultAction: { allow: {} },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: "ImageWebAcl",
            sampledRequestsEnabled: true,
          },
          rules: [
            {
              name: "RateLimitPerIp",
              priority: 0,
              action: wafMode === "block" ? { block: {} } : { count: {} },
              statement: {
                rateBasedStatement: {
                  limit: rateLimitPerFiveMinutes,
                  /** Per source IP, which is the only key this needs. */
                  aggregateKeyType: "IP",
                },
              },
              visibilityConfig: {
                cloudWatchMetricsEnabled: true,
                metricName: "RateLimitPerIp",
                sampledRequestsEnabled: true,
              },
            },
          ],
        });

    const distribution = new cloudfront.Distribution(
      this,
      "ImageDistribution",
      {
        comment: "Pinsplash images",
        defaultBehavior: {
          /**
           * **Origin Access Control, never the legacy Origin Access Identity.**
           * This factory creates the OAC *and* writes the bucket policy that
           * trusts it — a policy granting `s3:GetObject` to CloudFront's service
           * principal, conditioned on `AWS:SourceArn` matching this
           * distribution.
           *
           * **That condition is the security boundary.** Without it the policy
           * would trust the CloudFront service rather than *our* distribution,
           * and anyone's distribution in any account could be pointed at this
           * bucket and serve its contents. OAI could not express that condition
           * at all, which is the substance of why it is deprecated rather than
           * merely old.
           */
          origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),

          /** A browser that arrives on HTTP is sent to HTTPS rather than served. */
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,

          /**
           * **Reads only.** `GET_HEAD` is the narrowest list CloudFront offers.
           * Uploads never go through the distribution — they go straight to S3
           * with a presigned POST — so no write method has any reason to be
           * allowed, and allowing one would put a second, unaudited write path
           * in front of the bucket.
           */
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,

          /**
           * Costs nothing for AVIF and WebP, which are already compressed, and
           * matters if this bucket ever serves anything textual.
           */
          compress: true,

          cachePolicy,
          responseHeadersPolicy: responseHeaders,
        },

        /**
         * **`PRICE_CLASS_100`, and this is a cost decision worth questioning.**
         * It serves from North America, Europe and Israel only; a reader in Asia
         * or South America is answered from further away. For a portfolio
         * project with no audience outside those regions it is the cheaper
         * default, and `PRICE_CLASS_ALL` is a one-word change.
         *
         * **It is not the flat-rate plan.** `PriceClass` predates CloudFront's
         * flat-rate pricing plans and limits *edge locations*, not the billing
         * model — see `bin/app.ts` for what was measured about the plan itself.
         */
        priceClass: cloudfront.PriceClass.PRICE_CLASS_100,

        /**
         * **No `domainNames` and no certificate.** The distribution's own
         * `*.cloudfront.net` name serves the images. The Cloudflare design this
         * replaced needed a custom domain — R2's public address is uncacheable —
         * which meant moving a domain's nameservers and recreating its mail
         * records. Dropping the custom domain removed that blocker rather than
         * solving it. One stays possible later; nothing here assumes it.
         */

        /**
         * **No `defaultRootObject`.** Nothing requests `/` — every URL names an
         * object — and setting one would make the bucket's root a meaningful
         * path for no reason.
         */

        enableLogging: false,

        /**
         * **The ARN, not the id**, despite the property's name: CloudFront's
         * API takes a WAFv2 web ACL *ARN* here and a WAF Classic *id*. Passing
         * `webAcl.attrId` deploys without complaint and associates nothing,
         * which is the kind of mistake that looks like working infrastructure.
         */
        webAclId: webAcl?.attrArn,
      },
    );

    /**
     * Where an alarm goes, and why there is a topic even with no subscriber.
     *
     * **The email address is not in this repository.** It comes from
     * `--context alarmEmail=…` at deploy time, and if it is absent the topic is
     * still created so the alarms have somewhere to publish — an alarm with no
     * action is an alarm nobody sees. Subscribing later is a console click or a
     * second deploy. A personal address in a public repository is a small
     * mistake that cannot be taken back.
     *
     * SNS email is free at this volume: the allowance is a thousand
     * notifications a month, and an alarm firing more often than a handful of
     * times means there is a real problem rather than a billing one.
     */
    const alarmTopic = new sns.Topic(this, "ImageAlarmTopic", {
      displayName: "Pinsplash image CDN alarms",
    });

    const alarmEmail = this.node.tryGetContext("alarmEmail");
    if (typeof alarmEmail === "string" && alarmEmail.includes("@")) {
      alarmTopic.addSubscription(
        new subscriptions.EmailSubscription(alarmEmail),
      );
    }

    /**
     * Three alarms, all on CloudFront metrics that cost nothing.
     *
     * **The dimensions are written out, and a review found why that is not
     * optional.** Every CloudFront metric carries **two** dimensions —
     * `DistributionId` *and* `Region`, whose value is always `Global` because
     * CloudFront is a global service (AWS's CloudWatch metrics reference says so
     * explicitly). CloudWatch identifies a metric by its *exact* dimension set,
     * so a metric with only `DistributionId` is a different metric, and an empty
     * one.
     *
     * CDK's `distribution.metricRequests()` emits only `DistributionId`. Three
     * alarms built on it therefore watched a metric that has never had a data
     * point, and because they also set `NOT_BREACHING`, they would have sat
     * silent for ever: **the whole cost-detection layer was inert and looked
     * configured.** Exactly the "silently wrong rather than loudly broken" shape
     * this stack is supposed to avoid.
     *
     * So the metrics are constructed by hand rather than through the L2 helpers.
     * The helpers are more readable and wrong here.
     *
     * **The thresholds come from the free allowance.** A first draft used 50 000
     * requests per five minutes; against CloudFront's free tier of 10 M requests
     * a month that rate consumes the whole allowance in **under seventeen
     * hours**. The sustained rate that exactly uses it is 10 000 000 ÷ 8 640
     * five-minute periods = **1 157 per five minutes**, so these sit at about
     * four times that: above any single reader, and leaving days rather than
     * hours to react.
     *
     * **They detect; nothing here prevents.** The brake is manual — disable the
     * distribution — and the README's runbook says how.
     */
    const cloudFrontMetric = (
      metricName: string,
      statistic: string,
      period: Duration,
    ) =>
      new cloudwatch.Metric({
        namespace: "AWS/CloudFront",
        metricName,
        /**
         * Both dimensions, or the alarm matches nothing. `Global` is a literal
         * because CloudFront has no other value for it.
         */
        dimensionsMap: {
          DistributionId: distribution.distributionId,
          Region: "Global",
        },
        statistic,
        period,
      });

    const alarm = (
      id: string,
      options: {
        name: string;
        description: string;
        metric: cloudwatch.IMetric;
        threshold: number;
        evaluationPeriods?: number;
      },
    ) => {
      const created = new cloudwatch.Alarm(this, id, {
        alarmName: `${this.stackName}-${options.name}`,
        alarmDescription: options.description,
        metric: options.metric,
        threshold: options.threshold,
        evaluationPeriods: options.evaluationPeriods ?? 1,
        comparisonOperator:
          cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        /**
         * No traffic is the normal state of a portfolio project, and an alarm
         * that fires on silence trains its reader to ignore it.
         */
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      created.addAlarmAction(new cloudwatchActions.SnsAction(alarmTopic));
      return created;
    };

    /**
     * **Requests.** 5 000 per five minutes is four times the rate that would
     * exactly consume the monthly allowance, and about twice the most a single
     * determined reader could produce — one pass through all 2 582 artworks is
     * 2 582 requests, and a human cannot scroll that in five minutes.
     */
    alarm("ImageRequestsAlarm", {
      name: "requests-spike",
      description:
        "CloudFront requests ~4x the sustained rate that would consume the monthly free allowance",
      metric: cloudFrontMetric("Requests", "Sum", Duration.minutes(5)),
      threshold: numberContext("requestsAlarmThreshold", 5_000),
    });

    /**
     * **Bytes.** The same four-times margin on the 1 TB allowance, whose
     * sustained rate is about 116 MB per five minutes. Catches what the request
     * count misses: few requests each pulling a 1080 px variant, which is what
     * collecting originals looks like.
     */
    alarm("ImageBytesAlarm", {
      name: "bytes-spike",
      description:
        "CloudFront bytes downloaded ~4x the sustained rate that would consume the monthly free allowance",
      metric: cloudFrontMetric("BytesDownloaded", "Sum", Duration.minutes(5)),
      threshold: numberContext("bytesAlarmThreshold", 500 * 1024 * 1024),
    });

    /**
     * **Errors, which is a correctness alarm rather than a cost one** — and
     * gated on traffic, which a review showed it had to be.
     *
     * `4xxErrorRate` is an **unweighted percentage**: its only valid statistic
     * is `Average`, so on an idle site a *single* stale bookmarked URL returning
     * 404 in an otherwise empty fifteen-minute window averages **100 %**. The
     * docblock promised "a handful of 404s should not page anyone" and the alarm
     * did the opposite — on a project whose normal traffic is zero, that is the
     * most likely false positive in the stack.
     *
     * So it is a math expression, not a bare metric: the error rate is only
     * considered when there were enough requests for a percentage to mean
     * anything. `IF(requests >= 500, rate, 0)` — below that, the expression is
     * 0 and cannot breach.
     *
     * What it catches when it does fire is worth the care. M12 warns that
     * `laddersUpTo` returns an image's native width when no rung fits, which is
     * right against the museum's IIIF server and wrong against ours: our CDN
     * holds exactly four files per artwork, so an artwork narrower than 236 px
     * gets a `srcset` entry for a variant that was never built — a 403, and a
     * tile stuck on Retry for ever. And a bucket policy or OAC that stops
     * matching turns **every** image into a 403, with nothing in the app's logs
     * to say why, because the failure is between the browser and CloudFront.
     */
    const errorRateWithTraffic = new cloudwatch.MathExpression({
      expression: "IF(requests >= 500, rate, 0)",
      usingMetrics: {
        requests: cloudFrontMetric("Requests", "Sum", Duration.minutes(15)),
        rate: cloudFrontMetric("4xxErrorRate", "Average", Duration.minutes(15)),
      },
      period: Duration.minutes(15),
      label: "4xx rate, when there is enough traffic to mean anything",
    });

    alarm("ImageErrorRateAlarm", {
      name: "4xx-error-rate",
      description:
        "CloudFront 4xx rate high under real traffic: a srcset pointing at variants that were never built, or OAC no longer matching",
      metric: errorRateWithTraffic,
      threshold: numberContext("errorRateThreshold", 5),
      evaluationPeriods: 2,
    });

    /**
     * The account's monthly cost budget, and the only guard here against a
     * mistake neither of us predicted.
     *
     * **It is account-wide on purpose, not filtered to this stack's services.**
     * Every other protection in this file prevents a *named* failure — a public
     * bucket, a deleted bucket, a request flood. A budget's whole value is
     * catching the unnamed one: an EC2 instance left running from an unrelated
     * experiment, a NAT gateway, a second region's bootstrap. Filtering it to
     * CloudFront and S3 would make it tidier and useless for that.
     *
     * **It lives in this stack even though it is not an image resource**, and
     * that is a deliberate coupling: it has to exist from the *first* deploy,
     * and the first deploy is this one. A separate budget stack would be more
     * correct and would be the thing someone forgets to run. Move it out if the
     * account ever grows a second project.
     *
     * **Budgets notify. They do not cap, throttle, or stop anything.** Nothing
     * in AWS hard-limits spend. This sends email; acting on it is manual, and
     * the README's runbook is what to do.
     *
     * **It also lags**, by up to a day, because billing data does. That is the
     * entire reason the CloudWatch alarms above exist alongside it: those read
     * CloudFront metrics in minutes. The two instruments answer different
     * questions — "is something strange happening right now" and "is this month
     * going to cost more than expected".
     *
     * The first two budgets per account are free.
     */
    const monthlyBudgetUsd = numberContext("monthlyBudgetUsd", 5);

    /**
     * **AWS Budgets cannot publish to an SNS topic unless the topic says it
     * may.** This grant is the non-obvious half: without it the budget is
     * created, looks correct in the console, and silently fails to notify —
     * which is the same class of quiet failure as an alarm in the wrong region.
     */
    const topicPolicy = new sns.TopicPolicy(this, "AlarmTopicPolicy", {
      topics: [alarmTopic],
      policyDocument: new iam.PolicyDocument({
        statements: [
          new iam.PolicyStatement({
            sid: "AllowBudgetsToPublish",
            principals: [new iam.ServicePrincipal("budgets.amazonaws.com")],
            actions: ["SNS:Publish"],
            resources: [alarmTopic.topicArn],
            conditions: {
              StringEquals: { "aws:SourceAccount": this.account },
            },
          }),
        ],
      }),
    });

    const budgetSubscribers = [
      { subscriptionType: "SNS", address: alarmTopic.topicArn },
    ];

    /**
     * **Created after the topic policy, explicitly.** A review caught this:
     * Budgets validates that it can publish to the topic *at create time*, so
     * without an ordering dependency CloudFormation is free to create the budget
     * first and the first deploy fails non-deterministically with "Invalid SNS
     * topic" — the worst kind of failure, because retrying often fixes it and
     * teaches you nothing.
     *
     * `sns.TopicPolicy` is constructed by hand rather than through
     * `addToResourcePolicy` precisely so there is a handle to depend on; the
     * convenience method keeps its policy private.
     */
    const budget = new budgets.CfnBudget(this, "MonthlyCostBudget", {
      budget: {
        budgetName: `${this.stackName}-monthly-cost`,
        budgetType: "COST",
        timeUnit: "MONTHLY",
        budgetLimit: { amount: monthlyBudgetUsd, unit: "USD" },
      },
      notificationsWithSubscribers: [
        /**
         * **Forecast first, because it is the only one that warns in advance.**
         * An `ACTUAL` notification at 100 % tells you the money is already
         * spent; a `FORECASTED` one at 100 % says this month is heading there at
         * the current rate, which is while it can still be stopped.
         */
        {
          notification: {
            notificationType: "FORECASTED",
            comparisonOperator: "GREATER_THAN",
            threshold: 100,
            thresholdType: "PERCENTAGE",
          },
          subscribers: budgetSubscribers,
        },
        /** Half the budget, as the "look at this" signal. */
        {
          notification: {
            notificationType: "ACTUAL",
            comparisonOperator: "GREATER_THAN",
            threshold: 50,
            thresholdType: "PERCENTAGE",
          },
          subscribers: budgetSubscribers,
        },
        /** And the fact itself, when it happens. */
        {
          notification: {
            notificationType: "ACTUAL",
            comparisonOperator: "GREATER_THAN",
            threshold: 100,
            thresholdType: "PERCENTAGE",
          },
          subscribers: budgetSubscribers,
        },
      ],
    });

    budget.node.addDependency(topicPolicy);

    /**
     * What the application is allowed to do, as a policy with nothing attached
     * to it.
     *
     * **A managed policy, not a user, and no access keys.** CDK will happily
     * create an IAM user with a long-lived key pair; the brief forbids it and it
     * is the right call — a permanent credential in a repository or a Vercel
     * environment variable is the single most common way a bucket is lost.
     * Attaching this policy to a principal is a documented manual step at M14,
     * so the choice of principal stays a deployment decision rather than a code
     * one.
     *
     * **Three statements, because the prefixes differ.** The app presigns and
     * writes only under `pending/`, reads metadata and deletes under both, and
     * never needs `GetObject` on `images/` for delivery — CloudFront does that
     * with its own identity. `HeadObject` has no distinct IAM action; it is
     * authorised by `s3:GetObject`, which is why reads appear at all.
     */
    const applicationPolicy = new iam.ManagedPolicy(this, "ImageAppPolicy", {
      description:
        "Least-privilege image access for the Pinsplash app: presign uploads, verify, delete",
      statements: [
        new iam.PolicyStatement({
          sid: "WriteUploadsToPendingPrefix",
          actions: ["s3:PutObject"],
          resources: [bucket.arnForObjects(`${PENDING_PREFIX}*`)],
        }),
        new iam.PolicyStatement({
          sid: "ReadAndDeleteManagedObjects",
          actions: ["s3:GetObject", "s3:DeleteObject"],
          resources: [
            bucket.arnForObjects(`${PENDING_PREFIX}*`),
            bucket.arnForObjects(`${IMAGES_PREFIX}*`),
          ],
        }),
        new iam.PolicyStatement({
          sid: "WritePublishedVariants",
          actions: ["s3:PutObject"],
          resources: [bucket.arnForObjects(`${IMAGES_PREFIX}*`)],
        }),
      ],
    });

    /**
     * The five outputs, which are the only channel between this stack and the
     * app. Every one of them is something the app cannot know for itself: a
     * generated bucket name, a generated distribution domain.
     */
    new CfnOutput(this, "ImageBucketName", {
      value: bucket.bucketName,
      description: "S3_IMAGE_BUCKET_NAME for the application environment",
    });

    new CfnOutput(this, "DistributionId", {
      value: distribution.distributionId,
      description:
        "CloudFront distribution ID, for invalidations and the console",
    });

    new CfnOutput(this, "DistributionDomainName", {
      value: distribution.distributionDomainName,
      description: "The distribution's own *.cloudfront.net domain",
    });

    new CfnOutput(this, "CloudFrontBaseUrl", {
      value: `https://${distribution.distributionDomainName}`,
      description: "CLOUDFRONT_BASE_URL for the application environment",
    });

    new CfnOutput(this, "ImageRegion", {
      /**
       * `this.region` resolves to `AWS::Region` in the template rather than a
       * literal, which is what keeps the stack region-agnostic — and is why
       * `cdk synth` needs no account or region configured.
       */
      value: this.region,
      description: "AWS_REGION for the application environment",
    });

    new CfnOutput(this, "ApplicationPolicyArn", {
      value: applicationPolicy.managedPolicyArn,
      description:
        "Attach this to the principal the application runs as (M14, by hand)",
    });
  }
}
