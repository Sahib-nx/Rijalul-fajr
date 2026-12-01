"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Lock, ShieldCheck } from "lucide-react";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import { masjidRegistrationSchema } from "@/lib/validations/schemas";
import { submitMasjidRegistrationAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import {
  FieldHint,
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";

export function MasjidRegistrationForm({
  defaultDistrict = "",
  defaultArea = "",
  defaultRepName = "",
  accountEmail = "",
}: {
  defaultDistrict?: string;
  defaultArea?: string;
  defaultRepName?: string;
  accountEmail?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const inFlightRef = useRef(false);

  const [masjidName, setMasjidName] = useState("");
  const [area, setArea] = useState(defaultArea);
  const [district, setDistrict] = useState(defaultDistrict);
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [description, setDescription] = useState("");

  const [representativeName, setRepresentativeName] = useState(defaultRepName);
  const [representativePhone, setRepresentativePhone] = useState("");
  const [representativeEmail, setRepresentativeEmail] = useState(accountEmail);
  const [authorizationConfirmed, setAuthorizationConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedName, setSubmittedName] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlightRef.current || submitting) return;

    setError(null);

    const parsed = masjidRegistrationSchema.safeParse({
      masjidName,
      area,
      district,
      address,
      landmark,
      description,
      representativeName,
      representativePhone,
      representativeEmail,
      authorizationConfirmed,
    });

    if (!parsed.success) {
      const msg =
        parsed.error.issues[0]?.message ??
        "Please check all required Masjid registration fields.";
      setError(msg);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);

    try {
      const res = await submitMasjidRegistrationAction(parsed.data);
      if (res.error) {
        setError(res.error);
        toast({
          title: "Could not submit registration",
          description: res.error,
          type: "error",
        });
        return;
      }

      setSubmittedName(parsed.data.masjidName);
      toast({
        title: "Masjid registration submitted",
        description:
          "Your Masjid listing is pending administrator review.",
        type: "success",
      });
      router.refresh();
    } catch {
      setError("Network error while submitting your Masjid registration.");
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  if (submittedName) {
    return (
      <div className="rounded-3xl border border-[#183D32]/15 bg-white p-6 sm:p-9 space-y-5">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DCE6DE] text-[#183D32]">
          <CheckCircle2 className="h-6 w-6" />
        </div>
        <div className="space-y-2">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Registration Submitted for Review
          </h2>
          <p className="text-sm text-[#4D5E57] leading-relaxed">
            JazākAllāhu Khayran. Your registration for{" "}
            <span className="font-semibold text-[#183D32]">
              {submittedName}
            </span>{" "}
            has been received as pending. Administrators will verify your
            request before it appears in the public Masjids directory, and you
            will be notified once a decision is made.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 pt-1">
          <ButtonLink href="/settings#masjids">
            Track Status in Settings
          </ButtonLink>
          <ButtonLink href="/masjids" variant="outline">
            Explore Approved Masjids
          </ButtonLink>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-9 shadow-xs space-y-8"
    >
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {/* A. Masjid Information */}
      <section className="space-y-5">
        <div className="border-b border-[#183D32]/10 pb-3">
          <h2 className="font-serif text-xl font-semibold text-[#183D32]">
            A. Masjid Information
          </h2>
          <p className="mt-1 text-xs text-[#4D5E57]">
            Provide accurate Masjid location details so community members in
            your district can discover it easily.
          </p>
        </div>

        <div>
          <FieldLabel htmlFor="masjidName" required>
            Masjid Name
          </FieldLabel>
          <TextInput
            id="masjidName"
            name="masjidName"
            required
            maxLength={100}
            value={masjidName}
            onChange={(e) => setMasjidName(e.target.value)}
            placeholder="e.g., Masjid Hamza, Soura"
          />
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="area" required>
              Area / Locality
            </FieldLabel>
            <TextInput
              id="area"
              name="area"
              required
              maxLength={100}
              value={area}
              onChange={(e) => setArea(e.target.value)}
              placeholder="e.g., Soura, Pampore, Sopore"
            />
          </div>

          <div>
            <FieldLabel htmlFor="district" required>
              District
            </FieldLabel>
            <SelectInput
              id="district"
              name="district"
              required
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
            >
              <option value="" disabled>
                Select Kashmir district
              </option>
              {KASHMIR_DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </SelectInput>
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="address">Full Address (optional)</FieldLabel>
            <TextInput
              id="address"
              name="address"
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Mohalla, road, or Ward number"
            />
          </div>

          <div>
            <FieldLabel htmlFor="landmark">
              Nearby Landmark (optional)
            </FieldLabel>
            <TextInput
              id="landmark"
              name="landmark"
              maxLength={180}
              value={landmark}
              onChange={(e) => setLandmark(e.target.value)}
              placeholder="e.g., Near Main Market or Bridge"
            />
          </div>
        </div>

        <div>
          <FieldLabel htmlFor="description">
            Short Description (optional)
          </FieldLabel>
          <TextareaInput
            id="description"
            name="description"
            rows={3}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Briefly describe local Fajr community gatherings, hospitality, or helpful visitor notes..."
          />
        </div>
      </section>

      {/* B. Local Representative Information */}
      <section className="space-y-5">
        <div className="border-b border-[#183D32]/10 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif text-xl font-semibold text-[#183D32]">
              B. Local Representative Information
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#DCE6DE]/75 px-2.5 py-0.5 text-[11px] font-medium text-[#183D32]">
              <Lock className="h-3 w-3" />
              Kept Private
            </span>
          </div>
          <p className="mt-1 text-xs text-[#4D5E57]">
            Your contact details are visible only to authorised Valley
            administrators during verification and are never displayed on
            public Masjid pages.
          </p>
        </div>

        <div>
          <FieldLabel htmlFor="representativeName" required>
            Representative Name
          </FieldLabel>
          <TextInput
            id="representativeName"
            name="representativeName"
            required
            maxLength={100}
            value={representativeName}
            onChange={(e) => setRepresentativeName(e.target.value)}
            placeholder="Your full name"
          />
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="representativePhone" required>
              Contact Number
            </FieldLabel>
            <TextInput
              id="representativePhone"
              name="representativePhone"
              type="tel"
              required
              maxLength={25}
              value={representativePhone}
              onChange={(e) => setRepresentativePhone(e.target.value)}
              placeholder="+91 9XXXXXXXXX"
            />
            <FieldHint>
              Private phone number for administrator verification only.
            </FieldHint>
          </div>

          <div>
            <FieldLabel htmlFor="representativeEmail" required>
              Email Address
            </FieldLabel>
            <TextInput
              id="representativeEmail"
              name="representativeEmail"
              type="email"
              required
              readOnly={Boolean(accountEmail)}
              maxLength={254}
              value={representativeEmail}
              onChange={(e) => setRepresentativeEmail(e.target.value)}
              className={
                accountEmail ? "bg-[#F3F1E8]/80 text-[#4D5E57]" : undefined
              }
              placeholder="you@example.com"
            />
            {accountEmail && (
              <FieldHint>Prefilled from your signed-in account.</FieldHint>
            )}
          </div>
        </div>
      </section>

      {/* C. Authorisation Confirmation */}
      <section className="rounded-2xl border border-[#183D32]/15 bg-[#F3F1E8]/80 p-4 sm:p-5 space-y-3">
        <div className="flex items-start gap-2.5 text-xs text-[#263B35]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#183D32] mt-0.5" />
          <span>
            Listing a Masjid does not imply official institutional endorsement
            without local permission. Registrations remain pending until reviewed
            by Valley administrators.
          </span>
        </div>

        <label className="flex items-start gap-3 text-sm text-[#183D32] cursor-pointer">
          <input
            type="checkbox"
            name="authorizationConfirmed"
            required
            checked={authorizationConfirmed}
            onChange={(e) => setAuthorizationConfirmed(e.target.checked)}
            className="mt-1 h-4 w-4 shrink-0 rounded border-[#183D32]/35 text-[#183D32]"
          />
          <span className="leading-relaxed">
            I confirm that I am authorised to submit this Masjid registration
            request or have permission to use the Masjid&apos;s name for this
            community listing.
          </span>
        </label>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Link
          href="/masjids"
          className="text-sm font-medium text-[#4D5E57] hover:text-[#183D32] underline underline-offset-4"
        >
          ← Back to Masjids
        </Link>
        <Button type="submit" loading={submitting} size="lg">
          Submit Masjid Registration
        </Button>
      </div>
    </form>
  );
}
