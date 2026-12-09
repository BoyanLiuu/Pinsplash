import { SignIn } from "@clerk/nextjs";

/** The frame, the provider and the `<Suspense>` are in `(clerk)/layout.tsx`. */
export default function SignInPage() {
  return <SignIn />;
}
