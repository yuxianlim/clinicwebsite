import { createHash } from "node:crypto";
import { restrictedFictionalStagingEnabled } from "./deploymentMode";

export const stripeConfiguration = () => {
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  const publishable = process.env.STRIPE_PUBLISHABLE_KEY ?? "";
  const mode =
    secret.startsWith("sk_test_") && publishable.startsWith("pk_test_")
      ? "test"
      : secret.startsWith("sk_live_") && publishable.startsWith("pk_live_")
        ? "live"
        : null;
  return {
    mode,
    scope: mode
      ? createHash("sha256").update(`${secret}\0${publishable}`).digest("hex")
      : null,
  };
};

export const stagingStripeSandboxConfigured = () => {
  if (!restrictedFictionalStagingEnabled()) return true;
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  const publishable = process.env.STRIPE_PUBLISHABLE_KEY ?? "";
  const webhook = process.env.STRIPE_WEBHOOK_SECRET ?? "";
  return stripeConfiguration().mode === "test"
    && secret.startsWith("sk_test_")
    && publishable.startsWith("pk_test_")
    && webhook.startsWith("whsec_")
    && ![secret, publishable].some((value) => value.includes("_live_"));
};

export const sandboxPublishableKey = () => stripeConfiguration().mode === "test"
  ? (process.env.STRIPE_PUBLISHABLE_KEY ?? null)
  : null;

/** Stripe's publishable key is returned by authenticated/runtime APIs only.
 * NEXT_PUBLIC variables are deliberately rejected because Next.js freezes them at build time. */
export const stripeConfigurationErrors = () => {
  const errors: string[] = [];
  if (process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) errors.push('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY must be removed; use server-only STRIPE_PUBLISHABLE_KEY.');
  const secret = process.env.STRIPE_SECRET_KEY ?? '';
  const publishable = process.env.STRIPE_PUBLISHABLE_KEY ?? '';
  if (!secret || !publishable) errors.push('Matching Stripe secret and publishable keys are required.');
  else if (!stripeConfiguration().mode) errors.push('Stripe secret and publishable key modes do not match.');
  if (/^(?:sk_|rk_)/.test(publishable)) errors.push('A Stripe secret or restricted key cannot be used as the publishable key.');
  return errors;
};
