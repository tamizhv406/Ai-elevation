"use client";

import type { Elevation } from "@aes/shared";
import { useState } from "react";
import { Button, Field, Modal, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/utils";

export type DecisionKind = "approved" | "rejected" | "modification";

/**
 * Customer decision on the current version of a design: approve, reject, or request changes.
 * Render it only while a decision is being made (`{kind && <DecisionDialog key={kind} … />}`) so the note starts empty.
 */
export function DecisionDialog({ elevation: e, projectId, kind, onClose, onDone }: {
  elevation: Pick<Elevation, "id" | "name" | "current_version">;
  projectId: string;
  kind: DecisionKind;
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      if (kind === "modification") {
        await api.comments.create(projectId, { body: note.trim(), elevation_id: e.id, kind: "modification_request" });
        toast.success("Modification request sent to your designer");
      } else {
        await api.elevations.decide(e.id, kind, note.trim() || undefined);
        toast.success(kind === "approved" ? "Design approved — your designer has been notified" : "Design rejected");
      }
      onClose();
      await onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose}
      title={kind === "approved" ? "Approve this design?" : kind === "rejected" ? "Reject this design?" : "Request changes"}
      description={kind === "approved"
        ? `You are approving version ${e.current_version?.version_number ?? 1} of “${e.name}”. Your designer will be notified.`
        : kind === "modification" ? "Describe what you would like changed. Your designer will update the design." : "Let your designer know why (optional)."}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant={kind === "approved" ? "accent" : kind === "rejected" ? "danger" : "primary"} loading={busy}
          disabled={kind === "modification" && note.trim().length < 3} onClick={submit}>
          {kind === "approved" ? "Approve" : kind === "rejected" ? "Reject" : "Send request"}
        </Button>
      </>}>
      <Field label={kind === "modification" ? "Requested changes" : "Note"} htmlFor="dec_note"
        hint={kind === "modification" ? "At least 3 characters" : undefined} required={kind === "modification"}>
        <Textarea id="dec_note" value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={4000}
          placeholder={kind === "modification" ? "e.g. Could the ground floor use a warmer stone?" : ""} />
      </Field>
      {kind === "approved" && <p className="mt-3 text-xs text-charcoal-500">Approval confirms the concept direction. It is not a construction approval; your designer will prepare construction drawings separately.</p>}
    </Modal>
  );
}
