import "server-only";
import type { Email } from "./send";

// Plain HTML emails in the TierUp palette. Every template returns both html and text.

const INK = "#3B2314";
const GOLD = "#DDA15E";
const PINK = "#C13D93"; // accent-2-600: AA contrast for small text
const BG = "#FDFBF7";

/** PNG, not SVG: many mail clients block SVG images. The text name next to it covers blocked images. */
const logoUrl = () => `${process.env.APP_URL ?? "http://localhost:3000"}/logo-mark.png`;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function layout(opts: { kicker: string; title: string; paragraphs: string[]; cta?: { label: string; url: string }; footer?: string }) {
  const body = opts.paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55">${esc(p)}</p>`).join("");
  const cta = opts.cta
    ? `<p style="margin:22px 0"><a href="${esc(opts.cta.url)}" style="display:inline-block;background:${GOLD};color:${INK};text-decoration:none;font-weight:700;padding:11px 18px;border:1px solid ${GOLD}">${esc(opts.cta.label)}</a></p>
       <p style="margin:0 0 14px;font-size:12px;color:#827064">Or paste this link into your browser:<br>${esc(opts.cta.url)}</p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:${BG};color:${INK};font-family:Helvetica,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<div style="margin-bottom:28px"><img src="${esc(logoUrl())}" width="30" height="32" alt="" style="vertical-align:middle;border:0;margin-right:8px"><span style="vertical-align:middle;font-weight:800;font-size:20px">Tier<span style="color:${PINK}">Up</span></span> <span style="vertical-align:middle;font-weight:500;font-size:12px;color:${PINK}">Team Up, TierUp</span></div>
<div style="border:1px solid rgba(59,35,20,.18);padding:24px">
<div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:${PINK};margin-bottom:8px">${esc(opts.kicker)}</div>
<h1 style="font-size:24px;line-height:1.2;margin:0 0 16px">${esc(opts.title)}</h1>
${body}${cta}
</div>
<p style="font-size:12px;color:#827064;margin-top:18px">${esc(opts.footer ?? "You're receiving this because someone entered your email on TierUp, a peer-tutoring platform for DMV high schools.")}</p>
</div></body></html>`;
}

function text(opts: { title: string; paragraphs: string[]; cta?: { label: string; url: string } }) {
  return [opts.title, "", ...opts.paragraphs, ...(opts.cta ? ["", `${opts.cta.label}: ${opts.cta.url}`] : [])].join("\n");
}

function build(to: string, subject: string, opts: Parameters<typeof layout>[0]): Email {
  return { to, subject, html: layout(opts), text: text(opts) };
}

export function magicLinkEmail(to: string, url: string): Email {
  return build(to, "Your TierUp sign-in link", {
    kicker: "Sign in",
    title: "Here's your sign-in link",
    paragraphs: ["Click the button to sign in to TierUp. The link works once and expires in 24 hours."],
    cta: { label: "Sign in to TierUp", url },
    footer: "If you didn't ask for this, you can ignore this email.",
  });
}

export function parentConsentEmail(opts: {
  to: string;
  studentName: string;
  schoolName: string | null;
  role: "learner" | "tutor";
  url: string;
  /** The independent (paid) path explains payments and payouts instead of school oversight. */
  path?: "school" | "independent";
}): Email {
  if (opts.path === "independent") {
    const what =
      opts.role === "tutor"
        ? `${opts.studentName} wants to tutor other students on TierUp, as an independent tutor.`
        : `${opts.studentName} wants to get help from independent student tutors on TierUp.`;
    return build(opts.to, `${opts.studentName} needs your consent to use TierUp`, {
      kicker: "Parent consent",
      title: `Approve ${opts.studentName} for TierUp`,
      paragraphs: [
        what,
        "Independent sessions happen online, on a private one-time Google Meet, or in person at a public library (never at someone's home). TierUp's safety team approves every tutor and can see every chat, and anyone can report a problem. Your child signs in with their Gmail account, through Google.",
        opts.role === "tutor"
          ? "Tutors can volunteer for free or charge a rate. If your child charges, families pay them directly (TierUp doesn't handle the money), and you add the payment instructions."
          : "Sessions with volunteer tutors are free. You'll approve each paid session before it's booked, and pay the tutor's family directly.",
        `Your child can browse now, but can't ${opts.role === "tutor" ? "tutor" : "book"} until you approve.`,
      ],
      cta: { label: "Review and respond", url: opts.url },
    });
  }
  const what =
    opts.role === "tutor"
      ? `${opts.studentName} wants to tutor other students on TierUp and earn service hours.`
      : `${opts.studentName} wants to get help from student tutors on TierUp.`;
  return build(opts.to, `${opts.studentName} needs your consent to use TierUp`, {
    kicker: "Parent consent",
    title: `Approve ${opts.studentName} for TierUp`,
    paragraphs: [
      what,
      `TierUp connects high-school students${opts.schoolName ? ` at ${opts.schoolName}` : ""} for peer tutoring. Tutors are approved by their teachers, sessions happen in approved school spaces or on a private one-time Google Meet, and school staff can see every chat.`,
      "Your child can browse now, but can't book or tutor until you approve.",
    ],
    cta: { label: "Review and respond", url: opts.url },
  });
}

/** Under-18 independent tutors: the parent or guardian sets up and holds the payout account. */
export function parentPayoutEmail(opts: { to: string; studentName: string; url: string }): Email {
  return build(opts.to, `Stripe setup started: ${opts.studentName}'s payout account`, {
    kicker: "Payouts",
    title: `Set up where ${opts.studentName}'s pay goes`,
    paragraphs: [
      `${opts.studentName} wants to be paid through TierUp, with Stripe. Because they're under 18, Stripe requires the account to be yours, as their parent or guardian.`,
      "You'll add a bank account or debit card with Stripe, our payment provider. TierUp never sees or stores the bank or card details.",
      `Nothing is blocked meanwhile: ${opts.studentName} can still volunteer, and be paid directly if you've added payment instructions.`,
    ],
    cta: { label: "Set up the payout account", url: opts.url },
  });
}

/** Stripe finished: the tutor can now be paid through TierUp. */
export function stripeApprovedEmail(opts: { to: string; url: string }): Email {
  return build(opts.to, "Stripe approved: learners can pay you through TierUp", {
    kicker: "Payouts",
    title: "You can be paid through TierUp now",
    paragraphs: [
      "Stripe approved your payout account. Learners now see \"Through TierUp\" when they book a paid session with you.",
      "Payments are held until the session happens, then paid out on your payout schedule after TierUp's fee.",
    ],
    cta: { label: "Open dashboard", url: opts.url },
  });
}

/** An under-18 tutor turned on direct payment: their parent adds the payment instructions. */
export function parentInstructionsEmail(opts: { to: string; studentName: string; url: string }): Email {
  return build(opts.to, `Add payment instructions for ${opts.studentName}'s paid sessions`, {
    kicker: "Direct payments",
    title: `${opts.studentName} can be paid directly`,
    paragraphs: [
      `${opts.studentName} turned on paid tutoring, paid directly between families. Tell learners' families how to pay you, for example Venmo @parent-name, Zelle, or cash at the session.`,
      "Use your own account: payments go parent to parent, never to a teen's account. The instructions are shared only with a learner's parent after a paid booking, never on the profile or in chat. TierUp doesn't handle or refund direct payments.",
    ],
    cta: { label: "Add payment instructions", url: opts.url },
  });
}

/** Under-18 learners: the parent approves and pays for each independent session. */
export function parentPaymentEmail(opts: {
  to: string;
  studentName: string;
  tutorName: string;
  subjectName: string;
  when: string;
  total: string;
  url: string;
  /**
   * Paid directly between families: the price goes to the tutor's family; only TierUp's booking fee (total) is paid
   * here. `noFee`: there's no booking fee, so the parent only approves.
   */
  direct?: { priceText: string; noFee?: boolean } | null;
}): Email {
  if (opts.direct?.noFee) {
    return build(opts.to, `Approve ${opts.studentName}'s tutoring session`, {
      kicker: "Approve a booking",
      title: `${opts.studentName} wants to book a session`,
      paragraphs: [
        `${opts.subjectName} with ${opts.tutorName}, ${opts.when}.`,
        `${opts.studentName} chose to pay ${opts.tutorName}'s family directly: ${opts.direct.priceText} (Venmo, Zelle or cash).`,
        `After you approve, you'll see ${opts.tutorName}'s family's payment instructions. TierUp doesn't handle or refund direct payments.`,
        "The time is held for you for up to 12 hours. If you didn't expect this, you can ignore this email and the time will be released.",
      ],
      cta: { label: "Review and approve", url: opts.url },
    });
  }
  if (opts.direct) {
    return build(opts.to, `Approve ${opts.studentName}'s tutoring session`, {
      kicker: "Approve a booking",
      title: `${opts.studentName} wants to book a session`,
      paragraphs: [
        `${opts.subjectName} with ${opts.tutorName}, ${opts.when}.`,
        `${opts.studentName} chose to pay ${opts.tutorName}'s family directly: ${opts.direct.priceText} (Venmo, Zelle or cash), plus a ${opts.total} TierUp booking fee by card now.`,
        `After you approve and pay the booking fee, you'll see ${opts.tutorName}'s family's payment instructions. TierUp doesn't handle or refund direct payments. The booking fee is refunded if you cancel 24 hours or more before.`,
        "The time is held for you for up to 12 hours. If you didn't expect this, you can ignore this email and the time will be released.",
      ],
      cta: { label: `Review and pay the ${opts.total} booking fee`, url: opts.url },
    });
  }
  return build(opts.to, `Approve ${opts.studentName}'s tutoring session (${opts.total})`, {
    kicker: "Approve a payment",
    title: `${opts.studentName} wants to book a session`,
    paragraphs: [
      `${opts.subjectName} with ${opts.tutorName}, ${opts.when}, on Google Meet. Total ${opts.total}.`,
      "The time is held for you for up to 12 hours. Payment is held until the session happens, and cancelling up to 24 hours before is free.",
      "If you didn't expect this, you can ignore this email and the time will be released.",
    ],
    cta: { label: `Review and pay ${opts.total}`, url: opts.url },
  });
}

export type ApprovalEmailKind = "request" | "ready" | "reminder";

/**
 * Tutor approval emails to the endorsing teacher: the first request, the "ready to approve" follow-up
 * once a parent consents, and one reminder. Approving always happens in TierUp after signing in.
 */
export function tutorApprovalEmail(opts: {
  kind: ApprovalEmailKind;
  to: string;
  tutorName: string;
  tutorGrade: string | null;
  schoolName: string | null;
  subjects: { name: string; courseGrade: string | null }[];
  /** null when parent consent isn't part of the process. */
  consentGiven: boolean | null;
  url: string;
}): Email {
  const list = opts.subjects.map((s) => s.name).join(", ");
  const who = `${opts.tutorName}${opts.tutorGrade ? ` (${opts.tutorGrade} grade${opts.schoolName ? `, ${opts.schoolName}` : ""})` : opts.schoolName ? ` (${opts.schoolName})` : ""}`;
  const subjectLines = opts.subjects.map((s) => `• ${s.name}${s.courseGrade ? `: earned ${s.courseGrade}` : ""}`);
  const consentLine =
    opts.consentGiven === null
      ? "You can review and approve it now."
      : opts.consentGiven
        ? "Their parent has given consent, so you can approve now."
        : "Their parent hasn't given consent yet. You can review now and approve once they do; we'll email you when it's ready.";
  const copy = {
    request: {
      subject: `${opts.tutorName} asked you to approve them as a tutor`,
      kicker: "Tutor approval",
      title: `${opts.tutorName} wants to tutor ${list}`,
      intro: `${who} named you as the teacher who can vouch for them in:`,
    },
    ready: {
      subject: `Ready for your approval: ${opts.tutorName}, ${list}`,
      kicker: "Ready to approve",
      title: `You can now approve ${opts.tutorName}`,
      intro: `${who}'s parent has given consent. These subjects are waiting for you:`,
    },
    reminder: {
      subject: `Reminder: ${opts.tutorName} is waiting for your approval`,
      kicker: "Reminder",
      title: `${opts.tutorName} is still waiting`,
      intro: `${who} asked you to approve them as a tutor in:`,
    },
  }[opts.kind];
  return build(opts.to, copy.subject, {
    kicker: copy.kicker,
    title: copy.title,
    paragraphs: [
      copy.intro,
      ...subjectLines,
      opts.kind === "request" ? consentLine : opts.consentGiven === null ? "You can approve it now." : "Their parent has given consent.",
      "Approve each subject separately in TierUp; you can revoke approval at any time. Tutors earn service hours that you sign off on.",
    ],
    cta: { label: "Review requests", url: opts.url },
    footer: "You're receiving this because a student named you as their endorsing teacher on TierUp.",
  });
}

export function newRequestEmail(opts: { to: string; subject: string; learnerLabel: string; description: string; url: string }): Email {
  return build(opts.to, `New ${opts.subject} request on TierUp`, {
    kicker: "New request",
    title: `A ${opts.learnerLabel} needs help with ${opts.subject}`,
    paragraphs: [`"${opts.description}"`, "Reply on TierUp if you can help. Requests expire after 48 hours."],
    cta: { label: "See the request", url: opts.url },
    footer: "You're receiving this because a teacher approved you to tutor this subject on TierUp.",
  });
}

export function requestResponseEmail(opts: { to: string; tutorName: string; subject: string; message: string; url: string }): Email {
  return build(opts.to, `${opts.tutorName} replied to your ${opts.subject} request`, {
    kicker: "New reply",
    title: `${opts.tutorName} can help with ${opts.subject}`,
    paragraphs: [`"${opts.message}"`, "Book a time, message them first, or look at their profile."],
    cta: { label: "See replies", url: opts.url },
  });
}

export function bookingEmail(opts: { to: string; otherName: string; subject: string; when: string; where: string; meetUrl: string | null; url: string }): Email {
  return build(opts.to, `Booked: ${opts.subject} with ${opts.otherName}, ${opts.when}`, {
    kicker: "Booked",
    title: `You're set with ${opts.otherName}`,
    paragraphs: [
      `${opts.subject} · ${opts.when} · 45 min · ${opts.where}`,
      ...(opts.meetUrl
        ? [`Your one-time Google Meet: ${opts.meetUrl}`, "It opens 10 minutes before the start, only works for this session, and expires when it ends."]
        : ["Meet in person at the spot above. Check in on the app when you arrive."]),
    ],
    cta: { label: "Go to session", url: opts.url },
  });
}

export function parentBookingEmail(opts: { to: string; studentName: string; tutorName: string; subject: string; when: string; where: string; online?: boolean }): Email {
  return build(opts.to, `${opts.studentName} booked a ${opts.subject} session`, {
    kicker: "Booking",
    title: `${opts.studentName} booked a tutoring session`,
    paragraphs: [
      `${opts.subject} with ${opts.tutorName}, a teacher-approved student tutor.`,
      `${opts.when} · 45 min · ${opts.where}`,
      opts.online
        ? "Online sessions use a private, one-time Google Meet. In-person sessions happen only in approved school spaces."
        : "Sessions happen in person at school, in a space the school approves, and both students check in on the app when they arrive.",
    ],
  });
}

/**
 * Independent: a booking is confirmed, with its Meet or its library (learner, tutor, or parent).
 * amount null = a volunteer session ("Free · volunteer"); parents of volunteer sessions get
 * parentVolunteerBookingEmail instead.
 */
export function paidBookingEmail(opts: {
  to: string;
  audience: "learner" | "tutor" | "parent";
  otherName: string;
  studentName?: string;
  subject: string;
  when: string;
  durationMin: number;
  amount: string | null;
  /** Online sessions: the one-time Meet. Library sessions have none. */
  meetUrl: string | null;
  /** Library sessions: the library's name and a Google Maps link. */
  place?: { name: string; directionsUrl: string } | null;
  url: string;
  /**
   * Paid directly between families: the price, TierUp's booking fee, and (for the payer only) the tutor's family's
   * payment instructions. `parentPays`: the learner is under 18, so the instructions went to their parent.
   */
  /** `fee` is null when there's no booking fee. */
  direct?: { price: string; fee: string | null; instructions: string | null; parentPays: boolean } | null;
}): Email {
  const free = opts.amount === null && !opts.direct;
  const d = opts.direct;
  const directMoney = d
    ? {
        learner: d.parentPays
          ? `Pay directly · ${d.price} to ${opts.otherName}'s family. Your parent ${d.fee ? `paid the ${d.fee} booking fee and ` : "approved, and "}has the payment instructions.`
          : `Pay directly · ${d.price} to ${opts.otherName}'s family.${d.fee ? ` ✓ ${d.fee} booking fee paid.` : ""} TierUp doesn't handle or refund direct payments.`,
        tutor: `Paid directly · ${d.price} from ${opts.otherName}'s family, as arranged between your families. TierUp doesn't handle this payment.`,
        parent: `Pay directly · ${d.price} to ${opts.otherName}'s family.${d.fee ? ` ✓ ${d.fee} booking fee paid.` : ""} TierUp doesn't handle or refund direct payments.`,
      }[opts.audience]
    : null;
  const head = free || d
    ? {
        learner: { subject: `Booked: ${opts.subject} with ${opts.otherName}`, title: `You're booked with ${opts.otherName}`, money: `Free · volunteer. ${opts.otherName} volunteers their time, so there's nothing to pay.` },
        tutor: { subject: `New booking: ${opts.subject} with ${opts.otherName}`, title: `${opts.otherName} booked you`, money: "Free · volunteer. Once the learner confirms it happened, it goes into your volunteer log." },
        parent: { subject: `${opts.studentName} is booked: ${opts.subject}`, title: `${opts.studentName} is booked with ${opts.otherName}`, money: "Free · volunteer tutor. There's nothing to pay." },
      }[opts.audience]
    : {
    learner: { subject: `Booked: ${opts.subject} with ${opts.otherName}`, title: `You're booked with ${opts.otherName}`, money: `Paid ${opts.amount}. Payment is held until the session happens.` },
    tutor: { subject: `New paid booking: ${opts.subject} with ${opts.otherName}`, title: `${opts.otherName} booked you`, money: `You'll receive ${opts.amount} once the session is confirmed.` },
    parent: { subject: `${opts.studentName} is booked: ${opts.subject}`, title: `${opts.studentName} is booked with ${opts.otherName}`, money: `You paid ${opts.amount}. It's held until the session happens.` },
  }[opts.audience];
  return build(opts.to, head.subject, {
    kicker: "Booked",
    title: head.title,
    paragraphs: [
      `${opts.subject} · ${opts.when} · ${opts.durationMin} min · ${opts.place ? opts.place.name : "Google Meet"}`,
      ...(opts.place
        ? [
            `Meet at ${opts.place.name}, in the open study area or a booked study room. Directions: ${opts.place.directionsUrl}`,
            opts.audience === "parent"
              ? "Both of them check in on the app when they arrive, and you can see the check-ins from your payment link."
              : "Check in on the app when you arrive.",
          ]
        : opts.meetUrl
          ? [`Private Google Meet: ${opts.meetUrl}`, "It opens 10 minutes before the start, only works for this session, and expires when it ends."]
          : []),
      directMoney ?? head.money,
      ...(d?.instructions ? [`How to pay ${opts.otherName}'s family: ${d.instructions}`] : []),
      d
        ? `Free cancellation up to 24 hours before${d.fee ? ", and the booking fee is refunded" : ""}.`
        : free
          ? "Please cancel at least 24 hours ahead if you can't make it."
          : "Free cancellation up to 24 hours before the start.",
    ],
    cta: opts.audience === "parent" ? undefined : { label: "Go to session", url: opts.url },
  });
}

/** Independent, under 18: the parent's heads-up for a free (volunteer) booking. Nothing to approve. */
export function parentVolunteerBookingEmail(opts: { to: string; studentName: string; tutorName: string; subject: string; when: string; durationMin: number; where: string }): Email {
  return build(opts.to, `${opts.studentName} booked a free ${opts.subject} session`, {
    kicker: "Booking",
    title: `${opts.studentName} booked a free tutoring session`,
    paragraphs: [
      `${opts.subject} with ${opts.tutorName}, a volunteer tutor approved by TierUp.`,
      `${opts.when} · ${opts.durationMin} min · ${opts.where}`,
      "Free · volunteer tutor. There's nothing to pay and nothing to approve: this is just so you know.",
      opts.where === "Google Meet"
        ? "Online sessions use a private, one-time Google Meet that only works for this session."
        : "In-person sessions happen only at public libraries, and both of them check in on the app when they arrive.",
    ],
  });
}

/** Independent volunteer tutor: a confirmed session was added to their volunteer log. */
export function volunteerHoursAddedEmail(opts: { to: string; minutes: number; subject: string; url: string }): Email {
  const h = opts.minutes / 60;
  const amount = `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
  return build(opts.to, `${amount} added to your volunteer log`, {
    kicker: "Volunteer log",
    title: `${amount} added to your volunteer log`,
    paragraphs: [`Your ${opts.subject} session was confirmed, so it's now in your volunteer-hours log. You can download the log from your dashboard.`],
    cta: { label: "Open dashboard", url: opts.url },
  });
}

/** Independent: a payment was refunded (cancellation, not a fit, no Meet, or a review). */
export function paymentRefundedEmail(opts: { to: string; subject: string; when: string; amount: string; why: string }): Email {
  return build(opts.to, `Refund: ${opts.amount} for ${opts.subject}`, {
    kicker: "Refund",
    title: `We refunded ${opts.amount}`,
    paragraphs: [
      `${opts.subject} · ${opts.when}`,
      opts.why,
      "Refunds reach the card in 5 to 10 business days, depending on the bank.",
    ],
  });
}

// ─── Independent path: Trust & Safety and money notices ─────────────────────

export function safetyWarningEmail(opts: { to: string; name: string; reason: string }): Email {
  return build(opts.to, "A warning from TierUp's safety team", {
    kicker: "Warning",
    title: `${opts.name}, please review TierUp's rules`,
    paragraphs: [
      `TierUp's safety team reviewed a report about your activity: ${opts.reason}.`,
      "Keep all contact and payment on TierUp, meet only on the one-time Meet, and be respectful. Further reports can pause your account.",
    ],
  });
}

export function safetyPausedEmail(opts: { to: string; name: string; cancelled: number }): Email {
  return build(opts.to, "Your TierUp tutoring is paused", {
    kicker: "Paused",
    title: `${opts.name}, your tutoring is paused`,
    paragraphs: [
      "TierUp's safety team paused your independent tutoring after a report. Learners can't find or book you while it's paused.",
      opts.cancelled ? `${opts.cancelled} upcoming session${opts.cancelled === 1 ? " was" : "s were"} cancelled and the learners refunded.` : "",
      "Reply to this email if you think this is a mistake.",
    ].filter(Boolean),
  });
}

export function safetyReportAlertEmail(opts: { to: string; number: number; reason: string; against: string | null; url: string }): Email {
  return build(opts.to, `New independent-path report #${opts.number}`, {
    kicker: "Trust & Safety",
    title: `Report #${opts.number}${opts.against ? ` about ${opts.against}` : ""}`,
    paragraphs: [opts.reason],
    cta: { label: "Open Trust & Safety", url: opts.url },
  });
}

/** The tutor hears how a refund review ended. */
export function disputeDecisionEmail(opts: { to: string; subject: string; when: string; outcome: string }): Email {
  return build(opts.to, `Review decided: ${opts.subject}, ${opts.when}`, {
    kicker: "Payment review",
    title: "TierUp's safety team decided a review",
    paragraphs: [`${opts.subject} · ${opts.when}`, opts.outcome],
  });
}

/** "Did it happen?" after a paid session (at the end, then a day later). */
export function confirmSessionEmail(opts: { to: string; tutorName: string; subject: string; reminder: boolean; url: string; school?: boolean }): Email {
  return build(opts.to, opts.reminder ? `Reminder: how did ${opts.subject} go?` : `How did ${opts.subject} with ${opts.tutorName} go?`, {
    kicker: "Confirm your session",
    title: "How did it go?",
    paragraphs: (opts.school
      ? [
          `Let us know if your session with ${opts.tutorName} happened. Confirming sends ${opts.tutorName}'s service hours to their teacher for sign-off.`,
          '"No-show" or "Problem" goes privately to school staff instead.',
        ]
      : [
          `Let us know if your session with ${opts.tutorName} happened. Confirming pays ${opts.tutorName}; "No-show" or "Problem" puts the payment on hold for a review.`,
          "With no answer, it confirms on its own 48 hours after the session.",
        ]
    ).concat(`If it happened, you can also rate ${opts.tutorName} and leave a comment. It's optional, and your name is never shown.`),
    cta: { label: "Confirm it happened", url: opts.url },
  });
}

export function payoutSentEmail(opts: { to: string; amount: string; sessions: number; destination: string; forStudent?: string }): Email {
  return build(opts.to, `Payout sent: ${opts.amount}`, {
    kicker: "Payout",
    title: `${opts.amount} is on its way`,
    paragraphs: [
      `${opts.forStudent ? `${opts.forStudent}'s` : "Your"} earnings for ${opts.sessions} session${opts.sessions === 1 ? "" : "s"} went to ${opts.destination}.`,
      "Bank deposits usually arrive in 2 to 3 business days; instant payouts to a debit card in minutes.",
    ],
  });
}

export function payoutFailedEmail(opts: { to: string; amount: string; url: string }): Email {
  return build(opts.to, "A TierUp payout didn't go through", {
    kicker: "Payout",
    title: "We couldn't send your payout",
    paragraphs: [`Your payout of ${opts.amount} didn't go through. We'll try again automatically.`, "Check that your payout details in Stripe are up to date."],
    cta: { label: "Payout settings", url: opts.url },
  });
}

/** ID check failed, or payouts stopped working: the tutor is hidden until it's fixed. */
/** A report hid the tutor's profile on one path (SPEC §3 › Moderation), or it's visible again. */
export function profileHiddenEmail(opts: { to: string; name: string; hidden: boolean; by: "school" | "safety"; url: string }): Email {
  const team = opts.by === "school" ? "your school's staff" : "TierUp's Trust & Safety team";
  return build(opts.to, opts.hidden ? "Your tutor profile is hidden for now" : "Your tutor profile is visible again", {
    kicker: "Your profile",
    title: opts.hidden ? "Your profile is hidden while a report is reviewed" : "Your profile is visible again",
    paragraphs: opts.hidden
      ? [
          `Hi ${opts.name}, ${team} hid your tutor profile after a report. Learners can't find or book you until it's reviewed.`,
          "Sessions you already have booked stay on. If you think this is a mistake, reply to this email.",
        ]
      : [`Hi ${opts.name}, ${team} reviewed the report and your profile is visible to learners again.`],
    cta: { label: "Go to your dashboard", url: opts.url },
    footer: "You're receiving this because you tutor on TierUp.",
  });
}

export function setupProblemEmail(opts: { to: string; problem: "id" | "payout"; url: string }): Email {
  const id = opts.problem === "id";
  return build(opts.to, id ? "Your TierUp tutor profile isn't approved yet" : "Your TierUp payouts need attention", {
    kicker: "Action needed",
    title: id ? "Your profile isn't approved yet" : "Stripe needs more information",
    paragraphs: [
      id
        ? "TierUp's safety team looked at your tutor profile and couldn't approve it yet. Check that your name, age, subjects and headline are accurate, then update your profile and we'll take another look. Questions? Reply to this email."
        : "Stripe paused payouts to your account until it gets a few more details.",
      "Learners can't find you until this is fixed.",
    ],
    cta: { label: id ? "Update my profile" : "Fix it", url: opts.url },
  });
}

/** Trust & Safety approved a new independent tutor. */
export function tutorApprovedEmail(opts: { to: string; name: string; url: string }): Email {
  return build(opts.to, "You're approved to tutor on TierUp", {
    kicker: "Approved",
    title: `You're approved, ${opts.name}`,
    paragraphs: [
      "TierUp's safety team approved your tutor profile. Once the rest of your setup is done, learners can find and book you.",
      "Thanks for helping other students.",
    ],
    cta: { label: "Go to your dashboard", url: opts.url },
    footer: "You're receiving this because you tutor on TierUp.",
  });
}

/** Trust & Safety: a new independent tutor signed up and is waiting for approval. */
const NO_TEAM = "Nobody is on the Trust & Safety team yet, so nobody can approve them. Add someone in TierUp admin › Trust & Safety.";

export function newTutorReviewEmail(opts: { to: string; name: string; area: string | null; url: string; noTeam?: boolean }): Email {
  return build(opts.to, `New tutor to review: ${opts.name}`, {
    kicker: "Trust & Safety",
    title: `${opts.name} is waiting for approval`,
    paragraphs: [
      `${opts.name}${opts.area ? ` (${opts.area})` : ""} signed up as an independent tutor. Learners can't find them until TierUp approves them.`,
      ...(opts.noTeam ? [NO_TEAM] : []),
    ],
    cta: { label: "Review new tutors", url: opts.url },
  });
}

/** Daily, while independent tutors are waiting for TierUp's approval. */
export function tutorApprovalDigestEmail(opts: {
  to: string;
  url: string;
  noTeam?: boolean;
  tutors: { name: string; area: string | null; waiting: string; needsConsent: boolean }[];
}): Email {
  const n = opts.tutors.length;
  return build(opts.to, `${n} tutor${n === 1 ? " is" : "s are"} waiting for TierUp approval`, {
    kicker: "Trust & Safety",
    title: `${n} tutor${n === 1 ? "" : "s"} waiting for approval`,
    paragraphs: [
      ...opts.tutors.map((t) => `${t.name}${t.area ? ` (${t.area})` : ""}: waiting ${t.waiting}${t.needsConsent ? ", and for a parent's consent" : ""}.`),
      "Learners can't find them until they're approved.",
      ...(opts.noTeam ? [NO_TEAM] : []),
    ],
    cta: { label: "Review new tutors", url: opts.url },
  });
}

export function sessionConfirmedEmail(opts: { to: string; learnerName: string; subject: string; when: string; hours: string; url: string }): Email {
  return build(opts.to, `${opts.learnerName} confirmed your ${opts.subject} session`, {
    kicker: "Session done",
    title: "Nice work! Your hours went to your teacher",
    paragraphs: [
      `${opts.learnerName} confirmed your ${opts.subject} session on ${opts.when}.`,
      `${opts.hours} h went to your teacher for sign-off. You'll see them on your dashboard once they're approved.`,
    ],
    cta: { label: "See my hours", url: opts.url },
    footer: "You're receiving this because you tutor on TierUp.",
  });
}

export function sessionSummaryEmail(opts: { to: string; studentName: string; tutorName: string; subject: string; when: string; happened: string; notes: string | null }): Email {
  return build(opts.to, `Session summary: ${opts.studentName}'s ${opts.subject} session`, {
    kicker: "Session summary",
    title: `${opts.studentName}'s ${opts.subject} session`,
    paragraphs: [
      `${opts.when} with ${opts.tutorName}. ${opts.happened}`,
      ...(opts.notes ? [`Tutor's notes: "${opts.notes}"`] : []),
      "You get these summaries because you opted in when you gave consent.",
    ],
  });
}

/** The AI summary, to the learner and the tutor. */
export function aiSessionSummaryEmail(opts: { to: string; otherName: string; subject: string; when: string; topics: string[]; nextSteps: string[]; url: string }): Email {
  return build(opts.to, `What you covered: ${opts.subject} with ${opts.otherName}`, {
    kicker: "Session summary",
    title: `${opts.subject} with ${opts.otherName}`,
    paragraphs: [
      `${opts.when}. Here's what you covered, summarized by AI from the tutor's notes and your chat.`,
      "Topics covered:",
      ...opts.topics.map((t) => `• ${t}`),
      ...(opts.nextSteps.length ? ["Practice next:", ...opts.nextSteps.map((s) => `• ${s}`)] : []),
      "AI can get things wrong, so check anything that looks off with your tutor. School staff can see this summary too.",
    ],
    cta: { label: "Open the session", url: opts.url },
  });
}

/** FYI to the learner's parent: the AI summary, with a one-click way to stop these. */
export function aiSessionSummaryParentEmail(opts: { to: string; studentName: string; tutorName: string; subject: string; when: string; topics: string[]; nextSteps: string[]; stopUrl: string }): Email {
  return build(opts.to, `FYI: ${opts.studentName}'s ${opts.subject} tutoring session`, {
    kicker: "Session summary (FYI)",
    title: `${opts.studentName}'s ${opts.subject} session`,
    paragraphs: [
      `${opts.when}, with peer tutor ${opts.tutorName}. Here's what they covered, summarized by AI.`,
      "Topics covered:",
      ...opts.topics.map((t) => `• ${t}`),
      ...(opts.nextSteps.length ? ["Practice next:", ...opts.nextSteps.map((s) => `• ${s}`)] : []),
      "Nothing to do on your part. AI can get things wrong, so ask your child if anything looks off.",
    ],
    cta: { label: "Stop these emails", url: opts.stopUrl },
    footer: `You're getting this because ${opts.studentName} added your email on TierUp, a peer-tutoring platform for DMV high schools.`,
  });
}

/** Weekly digest for a class teacher: what their students worked on with peer tutors. */
export function teacherDigestEmail(opts: {
  to: string;
  teacherName: string | null;
  sessions: { studentName: string; className: string | null; subject: string; tutorName: string; when: string; topics: string[]; nextSteps: string[] }[];
  stopUrl: string;
}): Email {
  const count = opts.sessions.length;
  return build(opts.to, `Peer tutoring this week: ${count} session${count === 1 ? "" : "s"} with your students`, {
    kicker: "Weekly tutoring digest",
    title: `${count} tutoring session${count === 1 ? "" : "s"} this week`,
    paragraphs: [
      `${opts.teacherName ? `Hi ${opts.teacherName}, h` : "H"}ere's what your students worked on with TierUp peer tutors. They named you as their teacher for these classes.`,
      ...opts.sessions.flatMap((s) => [
        `${s.studentName} · ${[s.subject, s.className].filter(Boolean).join(", ")} · with ${s.tutorName}, ${s.when}`,
        `Covered: ${s.topics.join("; ")}`,
        ...(s.nextSteps.length ? [`Practice next: ${s.nextSteps.join(" ")}`] : []),
      ]),
      "Summaries are written by AI from the session, so they can get details wrong.",
    ],
    cta: { label: "Stop these weekly emails", url: opts.stopUrl },
    footer: "You're getting this weekly because students listed you as their teacher on TierUp.",
  });
}

export function sessionCancelledEmail(opts: { to: string; byName: string; subject: string; when: string; reason: string | null; url: string; moneyNote?: string }): Email {
  return build(opts.to, `Cancelled: ${opts.subject}, ${opts.when}`, {
    kicker: "Cancelled",
    title: `${opts.byName} cancelled ${opts.subject}`,
    paragraphs: [
      `The session on ${opts.when} is cancelled.${opts.reason ? ` Reason: "${opts.reason}"` : ""}`,
      "Any Google Meet link for it no longer works. You can book a new time on TierUp.",
      ...(opts.moneyNote ? [opts.moneyNote] : []),
    ],
    cta: { label: "Open TierUp", url: opts.url },
  });
}

export function subjectDecisionEmail(opts: { to: string; subject: string; approved: boolean; staffName: string; url: string }): Email {
  return build(opts.to, opts.approved ? `You're approved to tutor ${opts.subject}` : `Your ${opts.subject} tutoring approval was revoked`, {
    kicker: "Tutor approval",
    title: opts.approved ? `You can tutor ${opts.subject}` : `${opts.subject} approval revoked`,
    paragraphs: opts.approved
      ? [`${opts.staffName} approved you for ${opts.subject}. Learners can now find you, and you'll see ${opts.subject} requests on your dashboard.`]
      : [`${opts.staffName} revoked your approval for ${opts.subject}. Learners won't see you for it anymore. Ask them if you have questions.`],
    cta: { label: "Open dashboard", url: opts.url },
    footer: "You're receiving this because you tutor on TierUp.",
  });
}

export function hoursDecisionEmail(opts: { to: string; hours: number; subject: string; when: string; approved: boolean; url: string }): Email {
  return build(opts.to, opts.approved ? `${opts.hours}h approved` : `Hours not approved: ${opts.subject}, ${opts.when}`, {
    kicker: "Service hours",
    title: opts.approved ? `${opts.hours}h added to your total` : "Your teacher didn't approve these hours",
    paragraphs: [
      `${opts.subject} · ${opts.when}`,
      opts.approved ? "They now count toward your service-hour goal." : "Ask your teacher about it if you think this is a mistake.",
    ],
    cta: { label: "See my hours", url: opts.url },
    footer: "You're receiving this because you tutor on TierUp.",
  });
}

export function warningEmail(opts: { to: string; name: string; reason: string; schoolName: string }): Email {
  return build(opts.to, "A warning from your school about TierUp", {
    kicker: "Warning",
    title: `${opts.name}, please review TierUp's rules`,
    paragraphs: [
      `Staff at ${opts.schoolName} reviewed a report about your activity on TierUp: ${opts.reason}.`,
      "Keep all contact on TierUp, meet only in approved spaces or on the one-time Meet, and be respectful. Further reports can pause your account.",
    ],
  });
}

export function pausedEmail(opts: { to: string; name: string; schoolName: string; cancelled: number }): Email {
  return build(opts.to, "Your TierUp tutoring is paused", {
    kicker: "Paused",
    title: `${opts.name}, your tutoring is paused`,
    paragraphs: [
      `Staff at ${opts.schoolName} paused your tutoring after a report. Learners can't find or book you while it's paused.`,
      opts.cancelled ? `${opts.cancelled} upcoming session${opts.cancelled === 1 ? " was" : "s were"} cancelled and the learners were told.` : "",
      "Talk to your school's staff about next steps.",
    ].filter(Boolean),
  });
}

export function reportParentEmail(opts: { to: string; studentName: string; schoolName: string; summary: string }): Email {
  return build(opts.to, `${opts.schoolName} would like you to know about a TierUp report`, {
    kicker: "Safety notice",
    title: `About ${opts.studentName}'s use of TierUp`,
    paragraphs: [
      `School staff at ${opts.schoolName} are reviewing a report involving ${opts.studentName}: ${opts.summary}.`,
      "No action is needed from you right now. Staff may follow up; you can also contact the school directly.",
    ],
  });
}

export function reminderEmail(opts: {
  to: string;
  otherName: string;
  subject: string;
  when: string;
  where: string;
  meetUrl: string | null;
  url: string;
  /** Library sessions: a Google Maps link. */
  directionsUrl?: string | null;
}): Email {
  return build(opts.to, `Starting soon: ${opts.subject} with ${opts.otherName}`, {
    kicker: "Reminder",
    title: `${opts.subject} with ${opts.otherName} in about an hour`,
    paragraphs: [
      `${opts.when} · ${opts.where}`,
      ...(opts.directionsUrl ? [`Directions: ${opts.directionsUrl}`] : []),
      opts.meetUrl
        ? `Join from TierUp; the one-time Meet opens 10 minutes before the start.`
        : "Meet at the spot above. Check-in opens on the app 15 minutes before the start.",
    ],
    cta: { label: "Go to session", url: opts.url },
  });
}

/** In person: check-in just opened (15 minutes before the start). */
export function checkInNowEmail(opts: { to: string; otherName: string; subject: string; where: string; url: string }): Email {
  return build(opts.to, `Check in now: ${opts.subject} at ${opts.where}`, {
    kicker: "Check in",
    title: "You can check in now",
    paragraphs: [
      `Your ${opts.subject} session with ${opts.otherName} at ${opts.where} starts in 15 minutes.`,
      "When you get there, tap \"I'm here: check in\" on the session page. If only one of you checks in, the session is flagged.",
    ],
    cta: { label: "Check in", url: opts.url },
  });
}

/** In person: the other person checked in 15 minutes ago and this one hasn't (a possible no-show). */
export function checkInNudgeEmail(opts: { to: string; otherName: string; subject: string; where: string; url: string }): Email {
  return build(opts.to, `${opts.otherName} is waiting at ${opts.where}`, {
    kicker: "Check in",
    title: `${opts.otherName} checked in and is waiting`,
    paragraphs: [
      `Your ${opts.subject} session at ${opts.where} started 15 minutes ago, and you haven't checked in.`,
      "If you're there, check in on the app. If you can't make it, message them so they're not left waiting.",
    ],
    cta: { label: "Check in", url: opts.url },
  });
}

export function requestExpiredEmail(opts: { to: string; subject: string; description: string; replies: number; url: string }): Email {
  return build(opts.to, `Your ${opts.subject} request expired`, {
    kicker: "Request expired",
    title: `Your ${opts.subject} request closed after 48 hours`,
    paragraphs: [
      `"${opts.description}"`,
      opts.replies ? `It got ${opts.replies} repl${opts.replies === 1 ? "y" : "ies"}; you can still message or book those tutors.` : "No tutor replied in time. You can browse tutors or post it again.",
    ],
    cta: { label: "Find help", url: opts.url },
  });
}

export function staffReportAlertEmail(opts: { to: string; number: number; reason: string; against: string | null; url: string }): Email {
  return build(opts.to, `New TierUp report #${opts.number}`, {
    kicker: "New report",
    title: `Report #${opts.number}${opts.against ? ` about ${opts.against}` : ""}`,
    paragraphs: [opts.reason, "Review it in Moderation › Reports."],
    cta: { label: "Review report", url: opts.url },
    footer: "You're receiving this because you're TierUp staff at this school.",
  });
}

export function hoursDigestEmail(opts: { to: string; count: number; hours: number; confirmed: number; url: string }): Email {
  return build(opts.to, `${opts.count} service-hour entr${opts.count === 1 ? "y" : "ies"} waiting for sign-off`, {
    kicker: "Daily digest",
    title: `${opts.hours}h waiting for sign-off`,
    paragraphs: [
      `${opts.count} entr${opts.count === 1 ? "y is" : "ies are"} waiting; ${opts.confirmed} confirmed by the learner and ready for "Approve all confirmed".`,
    ],
    cta: { label: "Review hours", url: opts.url },
    footer: "You're receiving this because you're TierUp staff at this school.",
  });
}

export function unreadMessagesEmail(opts: { to: string; fromName: string; subject: string; count: number; url: string }): Email {
  // Message text is left out on purpose: replies happen on TierUp, where staff can see the chat.
  return build(opts.to, `${opts.fromName} sent you ${opts.count === 1 ? "a message" : `${opts.count} messages`}`, {
    kicker: "New message",
    title: `${opts.fromName} messaged you about ${opts.subject}`,
    paragraphs: ["Read and reply on TierUp."],
    cta: { label: "Open chat", url: opts.url },
  });
}

export function staffDomainVerifiedEmail(opts: { to: string; schoolName: string; url: string }): Email {
  return build(opts.to, `You can now join TierUp as ${opts.schoolName} staff`, {
    kicker: "Staff sign-up open",
    title: `${opts.schoolName} is verified`,
    paragraphs: [
      `Thanks for waiting. Staff at ${opts.schoolName} can now sign up with their school email.`,
      "The first teacher to join opens tutoring for your students.",
    ],
    cta: { label: "Sign up as staff", url: opts.url },
  });
}

/** Ratings and reviews (decision Q5): the parent gets a copy of the review their child posted. */
export function reviewParentEmail(opts: {
  to: string;
  studentName: string;
  tutorName: string;
  subject: string;
  when: string;
  stars: number | null;
  tags: string[];
  comment: string | null;
  url?: string;
}): Email {
  const stars = opts.stars ? `${"★".repeat(opts.stars)}${"☆".repeat(5 - opts.stars)} (${opts.stars} out of 5)` : null;
  return build(opts.to, `${opts.studentName} reviewed their ${opts.subject} session`, {
    kicker: "Review posted",
    title: `${opts.studentName}'s review of ${opts.tutorName}`,
    paragraphs: [
      `${opts.when}, ${opts.subject} with ${opts.tutorName}.`,
      ...(stars ? [`Rating: ${stars}`] : []),
      ...(opts.tags.length ? [`Tags: ${opts.tags.join(", ")}`] : []),
      ...(opts.comment ? [`Comment: "${opts.comment}"`] : []),
      "It shows on the tutor's profile with your student's grade, subject and month, never their name. Contact details are removed from comments.",
    ],
    ...(opts.url ? { cta: { label: "See the session", url: opts.url } } : {}),
    footer: "You're receiving this because you're the parent on file for this student on TierUp.",
  });
}

/** The tutor replied to the learner's review. */
export function reviewReplyEmail(opts: { to: string; tutorName: string; subject: string; reply: string; url: string }): Email {
  return build(opts.to, `${opts.tutorName} replied to your review`, {
    kicker: "Review reply",
    title: `${opts.tutorName} replied to your review`,
    paragraphs: [`About your ${opts.subject} session: "${opts.reply}"`],
    cta: { label: "See it", url: opts.url },
  });
}
