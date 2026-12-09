import { SignUp } from "@clerk/nextjs";

/** The frame, the provider and the `<Suspense>` are in `(clerk)/layout.tsx`. */
export default function SignUpPage() {
  return <SignUp />;
}
