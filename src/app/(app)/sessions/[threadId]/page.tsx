import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Chat } from "@/components/sessions/chat";
import { SessionPanel } from "@/components/sessions/session-panel";
import { SessionsLayout } from "@/components/sessions/sessions-layout";
import { requireOnboarded } from "@/server/policies/session";
import { listThreads, threadView } from "@/server/services/messaging";
import { requirePathScope } from "@/server/scope";

export const metadata: Metadata = { title: "Sessions" };

type Props = { params: Promise<{ threadId: string }>; searchParams: Promise<{ wrapup?: string }> };

export default async function ThreadPage({ params, searchParams }: Props) {
  const user = await requireOnboarded();
  const { threadId } = await params;
  const { wrapup } = await searchParams;
  const view = await threadView(user, threadId);
  if (!view) notFound();

  const staff = view.role === "staff";
  // A link to a chat on the other path (an email, a notification) switches to that path first,
  // so the banner and the thread list match the chat.
  const scope = await requirePathScope(user);
  if (!staff && view.path !== scope.path && scope.switchable && scope.held.includes(view.path)) {
    const next = `/sessions/${view.id}${wrapup === "1" ? "?wrapup=1" : ""}`;
    redirect(`/path?to=${view.path}&next=${encodeURIComponent(next)}`);
  }
  // Staff aren't participants, so they get the chat without a thread list.
  const threads = staff ? null : await listThreads(user, view.path);
  const title = staff
    ? `${view.tutor.name} → ${view.learner.name}`
    : view.role === "tutor"
      ? view.learner.name
      : view.tutor.name;

  return (
    <SessionsLayout threads={threads} selectedId={view.id}>
      <div className="flex min-h-[420px] flex-col border-divider lg:min-h-0 lg:border-r">
        <Chat key={view.id} threadId={view.id} title={title} initialMessages={view.messages} readOnly={staff} showSenders={staff} independent={view.path === "independent"} />
      </div>
      <div className="border-t border-divider lg:overflow-y-auto lg:border-t-0">
        <SessionPanel view={view} openWrapUp={wrapup === "1"} />
      </div>
    </SessionsLayout>
  );
}
