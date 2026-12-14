import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";

import {
  IMAGES_PREFIX,
  ImageStorageStack,
  PENDING_PREFIX,
  REQUIRED_REGION,
} from "../lib/image-storage-stack.js";

/**
 * What the stack actually synthesises (M11).
 *
 * **This is the only way to check infrastructure without deploying it**, and the
 * project's constraints forbid deploying during implementation. `Template.fromStack`
 * runs the same synthesis `cdk synth` does, in memory, and these assertions read
 * the resulting CloudFormation.
 *
 * **Every assertion below names a specific way the stack could be wrong in a way
 * nobody would notice.** A bucket that is private today and public after one
 * careless `PutBucketPolicy`; a distribution reaching S3 as the CloudFront
 * *service* rather than as *this distribution*; a `cdk destroy` that takes 2 582
 * artworks with it. None of those show up in a screenshot, none of them break a
 * build, and all of them are one property.
 *
 * Nothing here touches AWS. No credentials, no network, no account.
 */

let template: Template;

beforeAll(() => {
  template = Template.fromStack(
    new ImageStorageStack(new App(), "TestImageStorage"),
  );
});

describe("the bucket is private, and stays private", () => {
  it("blocks public access on all four settings", () => {
    /**
     * **Four, not one.** `BlockPublicAcls` and `IgnorePublicAcls` handle ACLs
     * that someone adds and ACLs that already exist; `BlockPublicPolicy` and
     * `RestrictPublicBuckets` do the same for bucket policies. The second of
     * each pair is the half people forget, and it is the half that matters
     * later: it is what stops a bucket that is private now from being opened by
     * anyone with permission to write a policy.
     */
    template.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  it("turns ACLs off entirely rather than only blocking public ones", () => {
    // `BucketOwnerEnforced` makes S3 reject any request carrying an ACL header,
    // so per-object permissions stop existing and the bucket policy becomes the
    // only grant worth auditing.
    template.hasResourceProperties("AWS::S3::Bucket", {
      OwnershipControls: {
        Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }],
      },
    });
  });

  it("encrypts objects at rest with SSE-S3", () => {
    template.hasResourceProperties("AWS::S3::Bucket", {
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
        ],
      },
    });
  });

  it("refuses plain-HTTP requests at the bucket, not just by convention", () => {
    /**
     * `enforceSSL: true` is one line in the stack and this statement is what it
     * produces. Asserting the statement rather than the flag is the point of a
     * template test: it checks the thing AWS will enforce.
     */
    template.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: "Deny",
            Action: "s3:*",
            Condition: { Bool: { "aws:SecureTransport": "false" } },
          }),
        ]),
      }),
    });
  });

  it("survives a stack deletion", () => {
    /**
     * **The one property whose absence is unrecoverable.** CDK's default is
     * `Destroy`, which on a bucket holding the published library would be a
     * silent, permanent loss the first time someone ran `cdk destroy` to tidy
     * up. `UpdateReplacePolicy` matters for the same reason: a change that
     * replaces the bucket must not delete the old one either.
     */
    template.hasResource("AWS::S3::Bucket", {
      DeletionPolicy: "Retain",
      UpdateReplacePolicy: "Retain",
    });
  });
});

describe("the bucket's lifecycle rules", () => {
  it("aborts incomplete multipart uploads", () => {
    // Orphaned multipart parts are invisible in the console and billed as
    // storage indefinitely — the most common way an S3 bill grows with nobody
    // adding a file.
    template.hasResourceProperties("AWS::S3::Bucket", {
      LifecycleConfiguration: Match.objectLike({
        Rules: Match.arrayWith([
          Match.objectLike({
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
            Status: "Enabled",
          }),
        ]),
      }),
    });
  });

  it("expires unclaimed uploads under the pending prefix", () => {
    /**
     * **This rule is what replaces an event-driven Lambda.** If a reader closes
     * the tab between the presigned upload and the completion call, the object
     * is orphaned and nothing will ever claim it. The alternative was an S3
     * event notification triggering a function to finish the job — more robust,
     * and costing a function, a role, an event wiring and a `sharp` layer.
     *
     * If this rule is ever removed, nothing fails: the bucket just accumulates
     * garbage that no code path can see. That is exactly why it is asserted.
     */
    template.hasResourceProperties("AWS::S3::Bucket", {
      LifecycleConfiguration: Match.objectLike({
        Rules: Match.arrayWith([
          Match.objectLike({
            Prefix: PENDING_PREFIX,
            ExpirationInDays: 1,
            Status: "Enabled",
          }),
        ]),
      }),
    });
  });
});

describe("CloudFront reaches S3 through Origin Access Control", () => {
  it("creates an Origin Access Control and uses it on the origin", () => {
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Origins: Match.arrayWith([
          Match.objectLike({ OriginAccessControlId: Match.anyValue() }),
        ]),
      }),
    });
  });

  it("creates no legacy Origin Access Identity", () => {
    /**
     * **Asserted as "no OAI *resource*", which is subtler than it looks.** A
     * first draft of this test checked that the string `OriginAccessIdentity`
     * appeared nowhere in the template — and it fails, because CloudFormation
     * requires an `S3OriginConfig.OriginAccessIdentity` field and CDK sets it to
     * the empty string to mean "not using one". The *empty* field is the
     * evidence of OAC; a `CloudFrontOriginAccessIdentity` resource would be the
     * evidence of OAI.
     *
     * OAI is deprecated for a reason that matters rather than for age: it cannot
     * express the `AWS:SourceArn` condition asserted below, so a bucket policy
     * trusting an OAI trusts it wherever it is used.
     */
    template.resourceCountIs(
      "AWS::CloudFront::CloudFrontOriginAccessIdentity",
      0,
    );
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Origins: Match.arrayWith([
          Match.objectLike({ S3OriginConfig: { OriginAccessIdentity: "" } }),
        ]),
      }),
    });
  });

  it("grants read to this distribution alone, not to CloudFront in general", () => {
    /**
     * **The single most important assertion in this file.** Without the
     * `AWS:SourceArn` condition, the policy grants `s3:GetObject` to the
     * CloudFront *service principal* — which means any CloudFront distribution,
     * in any AWS account, could be pointed at this bucket and serve its
     * contents. With it, only this distribution can.
     *
     * The grant is also `s3:GetObject` only, and only on objects: CloudFront
     * never needs to list the bucket, and granting `s3:ListBucket` would turn a
     * missing object into an enumerable index.
     */
    template.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: "Allow",
            Action: "s3:GetObject",
            Principal: { Service: "cloudfront.amazonaws.com" },
            Condition: {
              StringEquals: { "AWS:SourceArn": Match.anyValue() },
            },
          }),
        ]),
      }),
    });
  });
});

describe("the distribution's behaviour", () => {
  it("redirects HTTP to HTTPS", () => {
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: "redirect-to-https",
        }),
      }),
    });
  });

  it("allows reads only", () => {
    /**
     * Uploads go straight to S3 with a presigned POST, so no write method has
     * any reason to be allowed here — and allowing one would put a second,
     * unaudited write path in front of the bucket.
     */
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          AllowedMethods: ["GET", "HEAD"],
          CachedMethods: ["GET", "HEAD"],
        }),
      }),
    });
  });

  it("compresses responses", () => {
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({ Compress: true }),
      }),
    });
  });

  it("serves from its own domain, with no custom domain or certificate", () => {
    /**
     * The Cloudflare design this replaced needed a custom domain, because R2's
     * public address is uncacheable — which meant moving a domain's nameservers
     * and recreating its mail records. Asserting the absence keeps that blocker
     * from creeping back in by way of a convenience.
     */
    const distributions = template.findResources(
      "AWS::CloudFront::Distribution",
    );
    for (const resource of Object.values(distributions)) {
      const config = resource.Properties.DistributionConfig;
      expect(config.Aliases).toBeUndefined();
      expect(config.ViewerCertificate?.AcmCertificateArn).toBeUndefined();
    }
  });
});

describe("the cache policy forwards nothing", () => {
  it("keys the cache on the path alone", () => {
    /**
     * **Each forwarded value multiplies the cache.** A header in the cache key
     * means one stored copy per distinct value of it, so a single unnecessary
     * one turns a shared cache into a per-visitor one and N4's 90 % hit ratio
     * becomes unreachable.
     *
     * `Accept` is the tempting mistake: the museum's CDN varies on it to choose
     * a format, and ours must not — `<picture>` makes the *browser* choose, and
     * each format is already its own URL.
     */
    template.hasResourceProperties("AWS::CloudFront::CachePolicy", {
      CachePolicyConfig: Match.objectLike({
        ParametersInCacheKeyAndForwardedToOrigin: Match.objectLike({
          CookiesConfig: { CookieBehavior: "none" },
          HeadersConfig: { HeaderBehavior: "none" },
          QueryStringsConfig: { QueryStringBehavior: "none" },
        }),
      }),
    });
  });

  it("caches for a year, which content-hashed keys make safe", () => {
    const year = 31536000;
    template.hasResourceProperties("AWS::CloudFront::CachePolicy", {
      CachePolicyConfig: Match.objectLike({
        DefaultTTL: year,
        MaxTTL: year,
        MinTTL: year,
      }),
    });
  });
});

describe("response headers", () => {
  it("sets nosniff at the edge as well as on the object", () => {
    /**
     * Not redundancy for its own sake: an object written without the header —
     * by a script someone adds next year, or a hand-run `aws s3 cp` — still
     * cannot be sniffed into executing as something else.
     */
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          ContentTypeOptions: { Override: true },
        }),
      }),
    });
  });
});

describe("the application's IAM policy is least privilege", () => {
  it("creates no IAM user and no access key", () => {
    /**
     * **A permanent credential is how buckets are lost.** CDK will create an IAM
     * user with a long-lived key pair if asked; nothing here asks, and this
     * assertion is what keeps it that way. Attaching the policy to a principal
     * is a deliberate manual step at M14.
     */
    template.resourceCountIs("AWS::IAM::User", 0);
    template.resourceCountIs("AWS::IAM::AccessKey", 0);
  });

  it("grants no wildcard S3 action and no bucket-wide resource", () => {
    /**
     * Walks every statement rather than matching one, because the danger is an
     * *extra* statement rather than a wrong one — `s3:*` added "just to get it
     * working" is the thing that survives into production.
     */
    const policies = template.findResources("AWS::IAM::ManagedPolicy");
    expect(Object.keys(policies)).toHaveLength(1);

    for (const resource of Object.values(policies)) {
      for (const statement of resource.Properties.PolicyDocument.Statement) {
        const actions = [statement.Action].flat();
        for (const action of actions) {
          expect(action).not.toBe("s3:*");
          expect(action).not.toBe("*");
        }
        // Every resource is an object ARN under a known prefix, never the
        // bucket itself — the app has no reason to list or reconfigure it.
        const resources = [statement.Resource].flat();
        for (const entry of resources) {
          const rendered = JSON.stringify(entry);
          expect(
            rendered.includes(PENDING_PREFIX) ||
              rendered.includes(IMAGES_PREFIX),
          ).toBe(true);
        }
      }
    }
  });

  it("grants exactly the four actions the image service needs", () => {
    const policies = template.findResources("AWS::IAM::ManagedPolicy");
    const granted = new Set(
      Object.values(policies).flatMap((resource) =>
        resource.Properties.PolicyDocument.Statement.flatMap(
          (statement: { Action: string | string[] }) =>
            [statement.Action].flat(),
        ),
      ),
    );

    /**
     * `HeadObject` has no IAM action of its own — it is authorised by
     * `s3:GetObject`, which is why a read appears in a policy whose delivery
     * path is CloudFront's.
     */
    expect([...granted].sort()).toEqual([
      "s3:DeleteObject",
      "s3:GetObject",
      "s3:PutObject",
    ]);
  });
});

describe("the outputs the application is configured from", () => {
  it("exposes all five, plus the policy to attach", () => {
    /**
     * These are the only channel between the stack and the app, and each is
     * something the app cannot know for itself: a generated bucket name, a
     * generated distribution domain. A missing output is a deployment that
     * appears to succeed and an app that cannot be configured.
     */
    for (const name of [
      "ImageBucketName",
      "DistributionId",
      "DistributionDomainName",
      "CloudFrontBaseUrl",
      "ImageRegion",
      "ApplicationPolicyArn",
    ]) {
      template.hasOutput(name, Match.objectLike({ Value: Match.anyValue() }));
    }
  });
});

describe("the stack is deployable by someone other than its author", () => {
  it("hardcodes no account", () => {
    /**
     * A stack that reads an account during synthesis only synthesises on a
     * machine already logged in to that account, and `cdk synth` has to work
     * with no credentials at all — which is in the project's constraints and is
     * what keeps the template reviewable in CI.
     */
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toMatch(/\b\d{12}\b/);
  });

  it("generates the bucket name rather than carrying one", () => {
    // A literal name would collide on a second deployment and would put an
    // account-specific string in the repository.
    const buckets = template.findResources("AWS::S3::Bucket");
    for (const resource of Object.values(buckets)) {
      expect(resource.Properties.BucketName).toBeUndefined();
    }
  });
});

describe("the rate limit is off by default", () => {
  it("creates no web ACL and attaches none, so it costs nothing", () => {
    /**
     * **The default is the decision** (11 December). The rule costs about $6 a
     * month, and the arithmetic went against it: leaving CloudFront's free
     * allowance takes roughly 250 000 feed views a month, and a per-IP limit
     * misses what abuse actually looks like — many IPs each under any
     * threshold. This assertion is what keeps it from drifting back on.
     */
    template.resourceCountIs("AWS::WAFv2::WebACL", 0);
    const distributions = template.findResources(
      "AWS::CloudFront::Distribution",
    );
    for (const resource of Object.values(distributions)) {
      expect(resource.Properties.DistributionConfig.WebACLId).toBeUndefined();
    }
  });
});

describe("the rate limit, when switched on with --context waf=true", () => {
  let withWaf: Template;

  beforeAll(() => {
    const app = new App({ context: { waf: true } });
    withWaf = Template.fromStack(new ImageStorageStack(app, "TestWithWaf"));
  });

  it("scopes the web ACL to CloudFront and allows by default", () => {
    withWaf.hasResourceProperties("AWS::WAFv2::WebACL", {
      Scope: "CLOUDFRONT",
      DefaultAction: { Allow: {} },
    });
  });

  it("rate-limits per IP, generously enough not to block a real reader", () => {
    /**
     * **The threshold is the easiest thing here to get wrong.** One feed page
     * fetches about forty images and infinite scroll keeps going, so a reader
     * scrolling for a few minutes makes several hundred requests from one IP —
     * and the whole 2 582-artwork library in one pass is 2 582. A limit tuned
     * for a text site would block them and look like a broken CDN.
     *
     * A floor rather than an exact number: tuning is expected, tuning down into
     * breakage is not.
     */
    const acls = withWaf.findResources("AWS::WAFv2::WebACL");
    const rules = Object.values(acls).flatMap(
      (resource) => resource.Properties.Rules,
    );
    expect(rules).toHaveLength(1);

    const rate = rules[0].Statement.RateBasedStatement;
    expect(rate.AggregateKeyType).toBe("IP");
    expect(rate.Limit).toBeGreaterThanOrEqual(5000);
  });

  it("starts in count mode, so the threshold is observed before it blocks", () => {
    const acls = withWaf.findResources("AWS::WAFv2::WebACL");
    for (const resource of Object.values(acls)) {
      expect(resource.Properties.Rules[0].Action).toEqual({ Count: {} });
    }
  });

  it("is attached to the distribution by ARN, not by id", () => {
    /**
     * **The trap this exists for.** CloudFront's `WebACLId` takes a WAFv2 web
     * ACL **ARN** and a WAF Classic **id**. Passing `attrId` for a v2 ACL
     * deploys with no error and associates nothing — a rate limit present in
     * the template, visible in the console, enforcing nothing.
     */
    withWaf.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        WebACLId: { "Fn::GetAtt": [Match.anyValue(), "Arn"] },
      }),
    });
  });
});

describe("the alarms, which are the whole of the cost detection", () => {
  it("watches requests, bytes and the error rate, and notifies a topic", () => {
    template.resourceCountIs("AWS::CloudWatch::Alarm", 3);
    template.resourceCountIs("AWS::SNS::Topic", 1);

    /**
     * Only two carry a top-level `MetricName`: the 4xx alarm is a math
     * expression over two metrics, so its metrics are nested under `Metrics`.
     * The dimension test below walks both shapes.
     */
    for (const metric of ["Requests", "BytesDownloaded"]) {
      template.hasResourceProperties("AWS::CloudWatch::Alarm", {
        MetricName: metric,
        Namespace: "AWS/CloudFront",
      });
    }

    /**
     * **An alarm with no action is an alarm nobody sees**, which is the failure
     * mode worth asserting — it looks configured in the console and notifies
     * no one. Walked rather than matched, because `Match.anyValue()` cannot be
     * nested inside `arrayWith()` and the first draft of this test failed on
     * exactly that.
     */
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    for (const resource of Object.values(alarms)) {
      expect(resource.Properties.AlarmActions).toHaveLength(1);
    }
  });

  it("does not fire on silence", () => {
    /**
     * No traffic is the normal state of a portfolio project. An alarm that
     * treats missing data as breaching would fire every quiet night and train
     * its reader to ignore it — which is worse than having no alarm.
     */
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    for (const resource of Object.values(alarms)) {
      expect(resource.Properties.TreatMissingData).toBe("notBreaching");
      expect(resource.Properties.ComparisonOperator).toBe(
        "GreaterThanOrEqualToThreshold",
      );
    }
  });

  it("carries no email address in the template", () => {
    /**
     * The address arrives as `--context alarmEmail=…` at deploy time. The topic
     * exists regardless, because an alarm with no action is an alarm nobody
     * sees; the subscription is added when an address is supplied. A personal
     * address committed to a public repository is a small mistake that cannot
     * be undone.
     */
    template.resourceCountIs("AWS::SNS::Subscription", 0);
    expect(JSON.stringify(template.toJSON())).not.toMatch(
      /[\w.+-]+@[\w-]+\.\w+/,
    );
  });
});

describe("the alarm thresholds are derived from the free allowance", () => {
  /**
   * **Why this test exists at all.** The first draft used 50 000 requests per
   * five minutes, which sounds cautious and is not: CloudFront's free tier is
   * 10 M requests a month, so that rate consumes the whole allowance in under
   * seventeen hours. An alarm that only speaks after the month's budget is gone
   * is decoration.
   *
   * The sustained rate that exactly uses the allowance is 10 000 000 ÷ 8 640
   * five-minute periods = **1 157 requests per five minutes**. These bounds keep
   * the threshold in the band that is above any single reader and still leaves
   * days to react.
   */
  const SUSTAINED_FREE_REQUESTS_PER_5_MIN = 10_000_000 / (30 * 24 * 12);
  const HEAVIEST_PLAUSIBLE_READER = 2_582; // one pass through the whole library

  it("sets the request threshold above a real reader and below a runaway month", () => {
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    const requests = Object.values(alarms).find(
      (resource) => resource.Properties.MetricName === "Requests",
    );
    expect(requests).toBeDefined();

    const threshold = requests!.Properties.Threshold;
    expect(threshold).toBeGreaterThan(HEAVIEST_PLAUSIBLE_READER);
    expect(threshold).toBeLessThan(SUSTAINED_FREE_REQUESTS_PER_5_MIN * 10);
  });

  it("does not alarm on cache hit rate, which is a charged metric", () => {
    /**
     * N4 asks for a 90 % hit ratio, and CloudFront only publishes that metric
     * when `publishAdditionalMetrics` is on — charged per distribution per
     * month. M12 measures it by hand from the console. If this ever fails,
     * someone has turned on a paid metric.
     */
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    for (const resource of Object.values(alarms)) {
      expect(resource.Properties.MetricName).not.toBe("CacheHitRate");
    }
  });
});

describe("the cost budget, which catches the mistake nothing else names", () => {
  it("is a monthly cost budget for the whole account", () => {
    /**
     * **Account-wide on purpose.** Every other guard in this stack prevents a
     * *named* failure. A budget's value is the unnamed one — an instance left
     * running from an unrelated experiment, a second region's bootstrap.
     * Filtering it to CloudFront and S3 would be tidier and useless for that.
     */
    template.hasResourceProperties("AWS::Budgets::Budget", {
      Budget: Match.objectLike({
        BudgetType: "COST",
        TimeUnit: "MONTHLY",
        BudgetLimit: Match.objectLike({ Unit: "USD" }),
      }),
    });

    const budgets = template.findResources("AWS::Budgets::Budget");
    for (const resource of Object.values(budgets)) {
      // No cost filter: a filtered budget cannot see an unrelated surprise.
      expect(resource.Properties.Budget.CostFilters).toBeUndefined();
    }
  });

  it("warns on forecast, not only on the fact", () => {
    /**
     * **`FORECASTED` is the only notification that arrives while the money can
     * still be saved.** `ACTUAL` at 100 % reports that it is already spent. A
     * budget with only `ACTUAL` thresholds is a receipt.
     */
    const budgets = template.findResources("AWS::Budgets::Budget");
    const types = Object.values(budgets).flatMap((resource) =>
      resource.Properties.NotificationsWithSubscribers.map(
        (entry: { Notification: { NotificationType: string } }) =>
          entry.Notification.NotificationType,
      ),
    );
    expect(types).toContain("FORECASTED");
    expect(types).toContain("ACTUAL");
  });

  it("lets AWS Budgets publish to the alarm topic", () => {
    /**
     * **The non-obvious half, and a silent failure without it.** A budget
     * cannot publish to an SNS topic unless the topic's policy allows the
     * `budgets.amazonaws.com` principal. Omit the grant and the budget is
     * created, looks right in the console, and notifies nobody — the same class
     * of quiet failure as an alarm in the wrong region.
     *
     * The `aws:SourceAccount` condition keeps the grant to this account's
     * budgets rather than to the Budgets service at large.
     */
    template.hasResourceProperties("AWS::SNS::TopicPolicy", {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: "budgets.amazonaws.com" },
            Action: "SNS:Publish",
            Condition: {
              StringEquals: { "aws:SourceAccount": { Ref: "AWS::AccountId" } },
            },
          }),
        ]),
      }),
    });
  });

  it("notifies through the topic rather than an address in the template", () => {
    // Same reason as the alarms: a personal address in a public repository is a
    // small mistake that cannot be taken back.
    const budgets = template.findResources("AWS::Budgets::Budget");
    for (const resource of Object.values(budgets)) {
      for (const entry of resource.Properties.NotificationsWithSubscribers) {
        for (const subscriber of entry.Subscribers) {
          expect(subscriber.SubscriptionType).toBe("SNS");
        }
      }
    }
  });
});

describe("the mistakes that would be silently wrong rather than loudly broken", () => {
  it("gives every CloudFront metric both of its dimensions", () => {
    /**
     * **The finding that justifies this whole suite.** Every CloudFront metric
     * carries two dimensions — `DistributionId` *and* `Region`, whose value is
     * always `Global` — and CloudWatch identifies a metric by its exact
     * dimension set. CDK's `distribution.metricRequests()` emits only
     * `DistributionId`, so alarms built on it watch a metric that has never had
     * a data point. Combined with `NOT_BREACHING` they sit silent for ever:
     * **present in the console, configured-looking, and inert.**
     *
     * The earlier version of this file asserted `MetricName` and `Namespace` and
     * passed throughout. Dimensions are the part that decides whether an alarm
     * is connected to anything.
     */
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    expect(Object.keys(alarms)).toHaveLength(3);

    const dimensionSets: Array<Array<{ Name: string }>> = [];
    for (const resource of Object.values(alarms)) {
      const direct = resource.Properties.Dimensions;
      if (direct) dimensionSets.push(direct);
      for (const entry of resource.Properties.Metrics ?? []) {
        if (entry.MetricStat) {
          dimensionSets.push(entry.MetricStat.Metric.Dimensions);
        }
      }
    }

    // Three alarms, one of which is a math expression over two metrics.
    expect(dimensionSets).toHaveLength(4);
    for (const dimensions of dimensionSets) {
      const names = dimensions.map((dimension) => dimension.Name).sort();
      expect(names).toEqual(["DistributionId", "Region"]);
      expect(dimensions).toContainEqual({ Name: "Region", Value: "Global" });
    }
  });

  it("pins the region, because two services here only exist in us-east-1", () => {
    /**
     * CloudFront publishes its metrics only to `us-east-1` and WAF's
     * `CLOUDFRONT` scope only exists there. A deploy elsewhere produces three
     * alarms that can never fire — silently. The first version only documented
     * the requirement, and the "WAF fails loudly and guards the alarms"
     * argument died when the WAF became opt-in and off by default.
     */
    const stack = new ImageStorageStack(new App(), "RegionPinned");
    expect(stack.region).toBe(REQUIRED_REGION);
    // The account stays open, so synthesis still needs no credentials.
    expect(stack.account).toMatch(/\$\{Token\[AWS\.AccountId/);
  });

  it("does not serve unverified uploads through the distribution", () => {
    /**
     * `withOriginAccessControl` grants CloudFront `s3:GetObject` on
     * `<bucket>/*` — every prefix, including `pending/`, which holds uploads no
     * server has verified. Worse, the cache policy's one-year `minTtl` means
     * the edge would keep serving such an object long after the `pending/`
     * lifecycle rule deleted it from S3: deleting from S3 does not evict
     * CloudFront.
     *
     * An explicit `Deny`, because a `Deny` cannot be widened by a later
     * `Allow` — including one a future CDK version writes.
     */
    template.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: "Deny",
            Action: "s3:GetObject",
            Principal: { Service: "cloudfront.amazonaws.com" },
          }),
        ]),
      }),
    });
  });

  it("creates the budget after the topic policy that lets it publish", () => {
    /**
     * Budgets validates publish permission **at create time**, so without this
     * ordering CloudFormation may create the budget first and the deploy fails
     * with "Invalid SNS topic" — non-deterministically, which is the worst
     * kind, because retrying often fixes it and teaches nothing.
     */
    const budgets = template.findResources("AWS::Budgets::Budget");
    const policies = Object.keys(
      template.findResources("AWS::SNS::TopicPolicy"),
    );
    expect(policies).toHaveLength(1);

    for (const resource of Object.values(budgets)) {
      expect(resource.DependsOn).toContain(policies[0]);
    }
  });

  it("gates the 4xx alarm on there being enough traffic to mean anything", () => {
    /**
     * `4xxErrorRate`'s only valid statistic is `Average`, so on an idle site one
     * stale bookmarked URL returning 404 in an otherwise empty window averages
     * **100 %**. The alarm's own description promised a handful of 404s would
     * not page anyone; without a traffic gate it did the opposite, and zero
     * traffic is this project's normal state.
     */
    const alarms = template.findResources("AWS::CloudWatch::Alarm");
    const mathAlarms = Object.values(alarms).filter(
      (resource) => resource.Properties.Metrics,
    );
    expect(mathAlarms).toHaveLength(1);

    const mathAlarm = mathAlarms[0];
    expect(mathAlarm).toBeDefined();
    const expression = mathAlarm!.Properties.Metrics.find(
      (entry: { Expression?: string }) => entry.Expression,
    );
    expect(expression?.Expression).toMatch(/IF\(\s*requests\s*>=/);
  });

  it("rejects a non-numeric or zero context rather than synthesising it", () => {
    /**
     * `Number("")` is `0` — a threshold of zero alarms on every data point —
     * and `Number("x")` is `NaN`, which synthesises as `null` and is rejected at
     * deploy time rather than at synth. Both reached the template before this.
     */
    // `""` is deliberately absent rather than invalid — `--context key=` reads
    // as "use the default", which is the safe interpretation.
    for (const bad of ["not-a-number", "-5", "0"]) {
      expect(() =>
        Template.fromStack(
          new ImageStorageStack(
            new App({ context: { requestsAlarmThreshold: bad } }),
            "BadContext",
          ),
        ),
      ).toThrow(/must be a positive number/);
    }
  });
});

describe("the distribution answers cross-origin reads", () => {
  /**
   * **Because the app saves a download by fetching it, not by linking it.**
   *
   * `use-download.ts` does a cross-origin `fetch` and turns the response into a
   * blob, deliberately: a cross-origin `<a download>` is ignored by browsers and
   * navigates instead. Without `Access-Control-Allow-Origin` on the response
   * that read is blocked, so every published artwork's Download button fails —
   * which is what M12's second review pass found, after the control had worked
   * for two phases on the museum's server, which sends `*`.
   *
   * The bucket's own `cors` block is not this and cannot be: S3 CORS governs
   * requests made directly to S3, and with Origin Access Control the browser
   * never talks to S3 at all.
   */
  it("sends Access-Control-Allow-Origin on image responses", () => {
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        CorsConfig: {
          AccessControlAllowOrigins: { Items: ["*"] },
          AccessControlAllowMethods: { Items: ["GET", "HEAD"] },
          AccessControlAllowCredentials: false,
          OriginOverride: true,
        },
      },
    });
  });

  it("keeps nosniff alongside it", () => {
    /**
     * Adding `corsBehavior` replaces the whole policy object, so this asserts
     * the security header M11 put there did not fall out of it — the kind of
     * loss a CORS fix makes easy and nothing else would notice.
     */
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentTypeOptions: { Override: true },
        },
      },
    });
  });

  it("allows no write method through CORS", () => {
    /**
     * Reads are public; writes are not. A `PUT` or `POST` here would describe a
     * path the presigned-POST conditions and the private bucket exist to be the
     * only route for.
     */
    const policies = template.findResources(
      "AWS::CloudFront::ResponseHeadersPolicy",
    );
    for (const policy of Object.values(policies)) {
      const methods =
        policy.Properties.ResponseHeadersPolicyConfig.CorsConfig
          .AccessControlAllowMethods.Items;
      expect(methods).not.toContain("PUT");
      expect(methods).not.toContain("POST");
      expect(methods).not.toContain("DELETE");
      expect(methods).not.toContain("ALL");
    }
  });
});
