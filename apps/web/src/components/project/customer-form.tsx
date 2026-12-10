"use client";

import { ApiError, type Customer } from "@aes/shared";
import { useState, type FormEvent } from "react";
import { Button, Field, Input, Modal, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/utils";

type CustomerFormProps = { open: boolean; onClose: () => void; onSaved: (c: Customer) => void; existing?: Customer };

/** The form state is created fresh each time the dialog opens (keyed remount), so no reset effect is needed. */
export function CustomerFormModal(props: CustomerFormProps) {
  return props.open ? <CustomerFormDialog key={props.existing?.id ?? "new"} {...props} /> : null;
}

function CustomerFormDialog({ open, onClose, onSaved, existing }: CustomerFormProps) {
  const toast = useToast();
  const [form, setForm] = useState(() => existing
    ? { full_name: existing.full_name, email: existing.email, phone: existing.phone ?? "", address: existing.address ?? "", notes: existing.notes ?? "" }
    : { full_name: "", email: "", phone: "", address: "", notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (form.full_name.trim().length < 2) fe.full_name = "Enter the customer's name";
    if (!/^\S+@\S+\.\S+$/.test(form.email)) fe.email = "Enter a valid email";
    setErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      const body = { full_name: form.full_name.trim(), email: form.email.trim(), phone: form.phone || null, address: form.address || null, notes: form.notes || null };
      const c = existing ? await api.customers.update(existing.id, body) : await api.customers.create(body);
      toast.success(existing ? "Customer updated" : "Customer added");
      onSaved(c);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
      else toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title={existing ? "Edit customer" : "Add customer"} description="Customers can later be invited to view and approve their designs."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="customer-form" loading={busy}>{existing ? "Save" : "Add customer"}</Button></>}>
      <form id="customer-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2"><Field label="Full name" htmlFor="c_name" error={errors.full_name} required><Input id="c_name" value={form.full_name} onChange={set("full_name")} invalid={!!errors.full_name} /></Field></div>
        <Field label="Email" htmlFor="c_email" error={errors.email} required><Input id="c_email" type="email" value={form.email} onChange={set("email")} invalid={!!errors.email} /></Field>
        <Field label="Phone" htmlFor="c_phone" error={errors.phone}><Input id="c_phone" type="tel" value={form.phone} onChange={set("phone")} /></Field>
        <div className="sm:col-span-2"><Field label="Address" htmlFor="c_addr"><Input id="c_addr" value={form.address} onChange={set("address")} /></Field></div>
        <div className="sm:col-span-2"><Field label="Notes" htmlFor="c_notes"><Textarea id="c_notes" value={form.notes} onChange={set("notes")} /></Field></div>
      </form>
    </Modal>
  );
}
