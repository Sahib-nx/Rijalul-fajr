import React from "react";

export function FieldLabel({
  htmlFor,
  children,
  required,
}: {
  htmlFor: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="block text-sm font-medium text-[#183D32] mb-1.5"
    >
      {children}
      {required && <span className="text-[#8B2E2E] ml-1">*</span>}
    </label>
  );
}

export function TextInput({
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-xl border border-[#183D32]/20 bg-white px-3.5 py-2.5 text-sm text-[#17221E] placeholder:text-[#4D5E57]/60 transition focus:border-[#183D32] focus:outline-none focus:ring-2 focus:ring-[#C6A66A]/35 disabled:bg-[#F3F1E8] disabled:cursor-not-allowed ${className}`}
      {...props}
    />
  );
}

export function TextareaInput({
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`w-full rounded-xl border border-[#183D32]/20 bg-white px-3.5 py-2.5 text-sm text-[#17221E] placeholder:text-[#4D5E57]/60 transition focus:border-[#183D32] focus:outline-none focus:ring-2 focus:ring-[#C6A66A]/35 disabled:bg-[#F3F1E8] ${className}`}
      {...props}
    />
  );
}

export function SelectInput({
  className = "",
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full rounded-xl border border-[#183D32]/20 bg-white px-3.5 py-2.5 text-sm text-[#17221E] transition focus:border-[#183D32] focus:outline-none focus:ring-2 focus:ring-[#C6A66A]/35 disabled:bg-[#F3F1E8] ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function FieldHint({ children }: { children: React.ReactNode }) {
  return <p className="mt-1.5 text-xs text-[#4D5E57]">{children}</p>;
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1.5 text-xs font-medium text-[#8B2E2E]" role="alert">
      {message}
    </p>
  );
}
