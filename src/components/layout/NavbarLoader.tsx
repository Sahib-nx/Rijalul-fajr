import React, { Suspense } from "react";
import { getNavUserSummary } from "@/lib/auth/session";
import { Navbar } from "./Navbar";

async function NavbarWithSession() {
  const user = await getNavUserSummary();
  return <Navbar user={user} />;
}

/**
 * Streams navbar auth controls independently so public and member page shells
 * never stall waiting for Supabase user/profile/notification lookups.
 */
export function NavbarLoader() {
  return (
    <Suspense fallback={<Navbar user={null} authLoading />}>
      <NavbarWithSession />
    </Suspense>
  );
}
