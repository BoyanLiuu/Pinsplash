#!/usr/bin/env node
import { App } from "aws-cdk-lib";

import { ImageStorageStack } from "../lib/image-storage-stack.js";

/**
 * The CDK entry point (M11).
 *
 * **Account-agnostic, region-pinned**, which is a narrower claim than the first
 * version made and a review was right to insist on it.
 *
 * The account stays a CloudFormation pseudo-parameter, so:
 *
 * 1. **`cdk synth` works with no AWS credentials and no configured profile**,
 *    which is in the project's constraints and is asserted by a test. The moment
 *    a stack reads an account to decide something, it only synthesises on a
 *    machine already logged in to the right one.
 * 2. **The template deploys to any account**, so "deploy it to a personal
 *    account later" is configuration rather than a code change.
 * 3. **No `fromLookup` anywhere.** Those calls hit the live account during
 *    synthesis and cache the answer in `cdk.context.json`, which would make the
 *    build depend on an account and the repository carry its details.
 *
 * **The region is `us-east-1` and must be**, which the first version only
 * documented and therefore did not guarantee:
 *
 * - **CloudFront publishes its metrics only to `us-east-1`.** An alarm created
 *   elsewhere watches a metric that does not exist there — it never fires and
 *   reports nothing wrong.
 * - **WAF with `CLOUDFRONT` scope exists only in `us-east-1`**, so the optional
 *   rate limit cannot even be created elsewhere.
 *
 * The original argument was that the WAF's loud failure would guard the alarms'
 * silent one. That argument died when the WAF became opt-in and off by default:
 * the loud guard was gone and nothing stopped a deploy to the wrong region
 * producing three alarms that could never fire.
 *
 * **The pin is in `image-storage-stack.ts`, not here** — see `REQUIRED_REGION`.
 * A pin in this file would be bypassed by anything that constructs the stack
 * directly, which the tests do.
 *
 * ### Nothing here is deployed
 *
 * `cdk deploy` and `cdk bootstrap` are **not** part of this milestone and are
 * not in any script in this package — `package.json` offers `synth`, `diff`,
 * `typecheck` and `test` only. The deployment commands are documented as text in
 * the deployment guide and run by hand at M14, against a personal AWS account,
 * after billing alerts exist.
 *
 * ### The CloudFront flat-rate plan: measured, not assumed
 *
 * ARCHITECTURE Appendix G asks whether CloudFront's flat-rate Free Plan can be
 * configured in CloudFormation. **Checked against `aws-cdk-lib@2.278.0`: it
 * cannot.** There is no pricing-plan property on `CfnDistribution` or on the L2
 * `Distribution`, and `PriceClass` is a different and older thing — it limits
 * which edge locations serve a distribution, not which billing model applies.
 *
 * So the plan is selected **by hand in the CloudFront console**, and the
 * deployment guide says so. No property is invented to paper over it, and no
 * paid plan is silently accepted; the stack synthesises identically either way.
 * Re-check on a CDK upgrade — this is the kind of gap AWS closes quietly.
 */
const app = new App();

new ImageStorageStack(app, "PinsplashImageStorage", {
  description:
    "Private S3 bucket and CloudFront distribution for Pinsplash images (M11)",

  /**
   * Tags on every resource the stack creates, so a cost report can attribute
   * spend to this project rather than to "S3".
   */
  tags: {
    Project: "pinsplash",
    ManagedBy: "cdk",
  },
});
