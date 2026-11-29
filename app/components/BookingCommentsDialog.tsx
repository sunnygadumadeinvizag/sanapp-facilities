"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiPath } from "sanapp-common-ui";
import { Loader2, MessageSquare, Paperclip, Send, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { fmtIstDateTime } from "@/lib/ist";

type AttachmentItem = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

type CommentItem = {
  id: string;
  bookingId: string;
  authorRole: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string; username: string };
  attachments: AttachmentItem[];
};

type DecisionInfo = {
  bookingId: string;
  status: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  decisionFileName: string | null;
  decisionFileSize: number | null;
};

const ROLE_LABEL: Record<string, string> = {
  APPROVER: "Approver",
  BOOKER: "Requester",
  ADMIN: "App Admin",
};

export function BookingCommentsDialog({
  bookingId,
  title,
  onClose,
  onChanged,
}: {
  bookingId: string | null;
  title?: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<DecisionInfo | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(apiPath(`/api/bookings/${id}/comments`), { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load comments");
      setDecision(data.decision ?? null);
      setComments(data.comments ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load comments");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (bookingId) {
      setBody("");
      setFiles([]);
      void load(bookingId);
    }
  }, [bookingId, load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingId) return;
    if (!body.trim() && files.length === 0) {
      setError("Enter a comment or attach at least one file.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const form = new FormData();
      form.set("body", body.trim());
      for (const f of files) {
        form.append("files", f, f.name);
      }
      const res = await fetch(apiPath(`/api/bookings/${bookingId}/comments`), {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not post comment");
      setComments((prev) => [...prev, data.comment]);
      setBody("");
      setFiles([]);
      if (fileRef.current) fileRef.current.value = "";
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not post comment");
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={bookingId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-primary" />
            {title || "Booking Comments & Files"}
          </DialogTitle>
          <DialogDescription>
            View decision attachments and exchange comments or files. Bookings cannot be edited after approval/decline.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="space-y-4">
            {decision && (decision.decidedAt || decision.decisionFileName || decision.decisionNote) && (
              <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={decision.status === "CONFIRMED" ? "default" : "destructive"}>
                    {decision.status === "CONFIRMED" ? "Approved" : decision.status === "REJECTED" ? "Declined" : decision.status}
                  </Badge>
                  {decision.decidedBy && <span className="font-medium">by {decision.decidedBy}</span>}
                  {decision.decidedAt && (
                    <span className="text-muted-foreground">{fmtIstDateTime(decision.decidedAt)}</span>
                  )}
                </div>
                {decision.decisionNote && <p className="text-sm">{decision.decisionNote}</p>}
                {decision.decisionFileName && (
                  <div>
                    <a
                      href={apiPath(`/api/bookings/${decision.bookingId}/decision-file`)}
                      className="inline-flex items-center gap-1 rounded border bg-white px-2 py-1 text-xs font-medium text-primary hover:bg-muted"
                    >
                      <Paperclip className="h-3 w-3" />
                      {decision.decisionFileName}
                      {decision.decisionFileSize
                        ? ` (${Math.max(1, Math.round(decision.decisionFileSize / 1024))} KB)`
                        : ""}
                    </a>
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}

            <div className="space-y-2.5">
              {comments.length === 0 ? (
                <p className="text-xs text-muted-foreground">No comments yet.</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold">{c.author.name}</span>
                      <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                        {ROLE_LABEL[c.authorRole] ?? c.authorRole}
                      </Badge>
                      <span className="text-muted-foreground">{fmtIstDateTime(c.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm">{c.body}</p>
                    {c.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 border-t pt-2">
                        {c.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={apiPath(
                              `/api/bookings/${c.bookingId}/comments/${c.id}/attachments/${att.id}`
                            )}
                            className="inline-flex items-center gap-1 rounded border bg-muted/40 px-2 py-1 text-xs font-medium text-primary hover:bg-muted"
                          >
                            <Paperclip className="h-3 w-3" />
                            {att.fileName} ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <form onSubmit={submit} className="space-y-2.5 border-t pt-3">
              <Textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="Write a comment…"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-muted/50">
                  <Paperclip className="h-3.5 w-3.5" />
                  Attach file(s) (max 5 MB each)
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files ?? []);
                      setFiles((prev) => [...prev, ...picked]);
                    }}
                  />
                </label>
                <Button type="submit" size="sm" disabled={sending} className="gap-1.5">
                  {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Post
                </Button>
              </div>
              {files.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {files.map((f, idx) => (
                    <span
                      key={`${f.name}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-xs"
                    >
                      {f.name}
                      <button
                        type="button"
                        onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </form>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
