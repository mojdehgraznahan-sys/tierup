// TierUp story Reels engine. window.STORY = { scenes: [{ type, bg, phrases: [{ text, start, end }], start, end, ...params }],
// total }. Every element appears at a cue: "p2+0.3" (0.3 s after the scene's 2nd phrase starts) or "0.4" (seconds into
// the scene). renderAt(t) draws the frame at time t, so a render is the same every time.

const MARK = (stroke = "#3b2314") =>
  `<svg viewBox="0 0 64 64"><path d="M4 58 H18 V44 H32 V30 H46 V16 H60" fill="none" stroke="${stroke}" stroke-width="7"/><circle cx="53" cy="6" r="5" fill="#d954aa"/><circle cx="39" cy="20" r="5" fill="#dda15e"/></svg>`;
const esc = (s) => String(s ?? "");
const A = (at, fx = "rise", extra = "") => `data-in="${at ?? 0}" data-fx="${fx}" ${extra}`;

const C = {
  title(s) {
    const lines = (s.lines ?? []).map((l) => `<div class="h ${l.cls ?? ""}" ${A(l.at, l.fx ?? "rise")} style="font-size:${l.size ?? 104}px">${esc(l.text)}</div>`).join("");
    return `${s.kicker ? `<div class="kicker" ${A(s.kicker.at ?? 0)}>${esc(s.kicker.text)}</div>` : ""}${lines}${C._stickers(s)}`;
  },
  _stickers(s) {
    return (s.stickers ?? [])
      .map((k) => `<div class="sticker ${k.color ?? "pinkbg"}" ${A(k.at, "slam", `data-rot="${k.rot ?? 6}"`)} style="${k.pos ?? "right:-40px;top:40px"}">${esc(k.text)}</div>`)
      .join("") + (s.stamp ? `<div class="stamp" ${A(s.stamp.at, "slam", `data-rot="${s.stamp.rot ?? -9}"`)} style="${s.stamp.pos ?? "top:420px"}">${esc(s.stamp.text)}</div>` : "");
  },
  pile(s) {
    const cards = s.cards.map((c, i) => {
      const style = `left:${40 + (i % 2) * 220 + (i % 3) * 20}px;top:${i * (s.note ? 95 : 80)}px`;
      const at = c.at ?? (0.05 + i * (s.every ?? 0.32)).toFixed(2);
      return s.note
        ? `<div class="pcard note" ${A(at, "drop", `data-rot="${(i % 2 ? 1 : -1) * (3 + i)}"`)} style="${style}"><b>${esc(c.title)}</b>${c.meta ? `<i>${esc(c.meta)}</i>` : ""}</div>`
        : `<div class="pcard" ${A(at, "drop", `data-rot="${(i % 2 ? 1 : -1) * (4 + i)}"`)} style="${style}"><div class="thumb"><b>${esc(c.title)}</b></div><div class="meta">${esc(c.meta ?? "")}</div></div>`;
    }).join("");
    return `<div class="pile">${cards}</div>${C._stickers(s)}`;
  },
  _phone(inner, s) {
    return `<div class="phone"><div class="screen"><div class="notch"></div>${inner}</div>${s.finger ? `<div class="finger" ${A(s.finger.at, "tap")} style="${s.finger.pos}"></div>` : ""}${C._stickers(s)}</div>`;
  },
  chat(s) {
    const msgs = s.msgs.map((m) => {
      if (m.typing) return `<div class="bub them typing" ${A(m.at, "pop", `data-out="${m.out}"`)}><span></span><span></span><span></span></div>`;
      return `${m.name ? `<div class="who" ${A(m.at)}>${esc(m.name)}</div>` : ""}<div class="bub ${m.me ? "me" : "them"}" ${A(m.at, "pop")} ${m.bold ? 'style="font-weight:700"' : ""}>${esc(m.text)}</div>`;
    }).join("");
    return C._phone(`<div class="appbar"><b>${esc(s.name)}</b></div><div class="chat">${msgs}</div>`, s);
  },
  search(s) {
    const cards = s.cards.map((c) => `
      <div class="tcard ${c.dim ? "" : "hot"}" ${A(c.at, "slideup")} ${c.dim ? 'style="opacity:.55"' : ""}>
        <div class="row"><div class="ava ${c.dim ? "g" : ""}">${esc(c.initials)}</div><div><div class="n">${esc(c.name)}</div><div class="s">${esc(c.sub)}</div></div>${c.rating ? `<div style="margin-left:auto;font-weight:800;font-size:32px">★ ${c.rating}</div>` : ""}</div>
        ${c.quote ? `<div class="s" ${A(c.quoteAt ?? c.at)}>“${esc(c.quote)}”</div>` : ""}
        ${(c.badges ?? []).length ? `<div class="chips">${c.badges.map((b) => `<span class="chip ${b.tone ?? "gold"}" ${A(b.at ?? c.at, "pop")}>${esc(b.text)}</span>`).join("")}</div>` : ""}
      </div>`).join("");
    return C._phone(
      `<div class="appbar"><span class="mini">${MARK()}<b>Tier<span class="pink">Up</span></b></span><b style="margin-left:auto;font-size:30px;color:var(--muted)">${esc(s.header ?? "Find help")}</b></div>
       <div class="search">🔍 <span data-type="${esc(s.query)}" data-in="${s.queryAt ?? 0.1}" data-dur="${s.typeDur ?? 0.9}"></span><i class="caret"></i></div>${cards}`,
      s,
    );
  },
  book(s) {
    const days = s.days ?? ["Mon", "Tue", "Wed", "Thu", "Fri"], rows = s.rows ?? ["Lunch", "3:30", "4:30"];
    const open = new Set(s.open ?? []), picks = new Set(s.picks ?? []);
    const grid = `<div></div>` + days.map((d) => `<div class="lab">${d}</div>`).join("") +
      rows.map((r) => `<div class="lab">${r}</div>` + days.map((d) => {
        const k = `${r}-${d}`;
        return `<div class="c ${open.has(k) || picks.has(k) ? "ok" : ""}" ${picks.has(k) ? `data-select="${s.pickAt}"` : ""}></div>`;
      }).join("")).join("");
    return C._phone(
      `<div class="appbar"><b>${esc(s.title)}</b></div><div class="grid">${grid}</div>
       ${s.confirm ? `<div class="confirm" ${A(s.confirm.at, "slideup")}><b>${esc(s.confirm.title)}</b>${s.confirm.lines.map(esc).join("<br>")}</div>` : ""}`,
      s,
    );
  },
  notify(s) {
    return `<div class="notes">${s.items.map((n) => `<div class="notif" ${A(n.at, "drop0")}><div class="ic">${MARK()}</div><div class="tx"><span class="ap">TierUp · ${esc(n.ago ?? "now")}</span><span class="tt">${esc(n.title)}</span><span class="bd">${esc(n.body)}</span></div></div>`).join("")}</div>${C._stickers(s)}`;
  },
  meet(s) {
    return `<div class="meet" ${A(s.at ?? 0, "slideup")}>
      <div class="mbar"><span>🔒 ${esc(s.banner ?? "Google Meet · private link")}</span><span>${esc(s.clock ?? "7:00 PM")}</span></div>
      <div class="tiles">${s.tiles.map((t) => `<div class="tile"><div class="ava ${t.g ? "g" : ""}">${esc(t.initials)}</div><span>${esc(t.name)}</span></div>`).join("")}</div>
      ${(s.msgs ?? []).map((m) => `<div class="msg" ${A(m.at, "pop")}>${esc(m.text)}</div>`).join("")}
      <div class="mbar" style="justify-content:center"><div class="dots"><i></i><i></i><i></i><i class="end"></i></div></div>
    </div>${C._stickers(s)}`;
  },
  speak(s) {
    return `<div style="width:880px;display:flex;flex-direction:column;gap:26px">${s.bubbles.map((b) => `<div class="speak ${b.right ? "r" : ""}" ${A(b.at, "pop")}>${esc(b.text)}</div>`).join("")}</div>${C._stickers(s)}`;
  },
  checkin(s) {
    return `<div class="checkin" ${A(s.at ?? 0, "slideup")}>
      <span class="kicker">${esc(s.kicker ?? "In person · public library")}</span>
      <div class="place">📍 ${esc(s.place)}</div><div class="when">${esc(s.when)}</div>
      ${s.rows.map((r) => `<div class="ci" ${A(r.at, "pop")}><span class="ok">✓</span>${esc(r.text)}</div>`).join("")}
      ${s.note ? `<div class="nt" ${A(s.note.at, "pop")}>${esc(s.note.text)}</div>` : ""}
    </div>${C._stickers(s)}`;
  },
  approve(s) {
    return `<div class="mail" ${A(s.at ?? 0, "slideup")}>
      <div class="hd">${MARK("#fdfbf7")}<span>TierUp · to you</span></div>
      <div class="bd"><div class="t">${esc(s.title)}</div>${s.lines.map((l) => `<div class="l">${esc(l)}</div>`).join("")}
      <div class="btn" data-done="${s.doneAt}" data-donetext="${esc(s.doneText ?? "✓ Approved")}">${esc(s.button ?? "Approve booking")}</div></div>
    </div>${s.finger ? `<div class="finger" ${A(s.finger.at, "tap")} style="${s.finger.pos}"></div>` : ""}${C._stickers(s)}`;
  },
  work(s) {
    const items = s.items.map((it) => {
      if (it.fbd) return `<svg class="fbd" viewBox="0 0 760 520" ${A(it.at, "pop")}>${it.fbd}</svg>`;
      if (it.step) return `<div class="step" ${A(it.at)}><b>${it.step}</b>${esc(it.text)}</div>`;
      return `<div class="${it.cls ?? "eq"}" ${A(it.at, it.fx ?? (it.cls === "ans" ? "slam" : it.cls === "arrow" ? "pop" : "rise"))}>${esc(it.text)}</div>`;
    }).join("");
    return `<div class="work">${items}${C._stickers({ stickers: (s.stickers ?? []).map((k) => ({ pos: "right:-70px;top:-90px", ...k })) })}</div>`;
  },
  doc(s) {
    return `<div class="doc">
      <div class="t">${esc(s.title)}</div>
      ${s.paras.map((p) => `<p ${p.at !== undefined ? A(p.at) : 'data-in="0" data-fx="rise"'}>${p.html}</p>`).join("")}
      ${(s.comments ?? []).map((c) => `<div class="cmt" ${A(c.at, "pop")} style="${c.pos}">${esc(c.text)}</div>`).join("")}
      ${(s.marks ?? []).map((m) => `<div class="red" ${A(m.at ?? 0, "slam", `data-rot="${m.rot ?? -8}"`)} style="${m.pos}">${esc(m.text)}</div>`).join("")}
    </div>${C._stickers(s)}`;
  },
  grade(s) {
    return `<div class="test" ${A(s.at ?? "p1", "slideup", 'data-rot="-3"')}>
      <div class="t1">${esc(s.title)}</div><div class="t2">${esc(s.sub)}</div>
      <div class="lines"><i style="width:92%"></i><i style="width:78%"></i><i style="width:86%"></i><i style="width:64%"></i><i style="width:90%"></i></div>
      <div class="grade ${s.green ? "green" : ""}" ${A(s.stampAt, "slam", 'data-rot="-12"')} style="${s.stampSize ? `font-size:${s.stampSize}px` : ""}">${esc(s.stamp)}</div>
    </div>${s.confetti !== false ? `<div class="confetti" data-in="${s.stampAt}"></div>` : ""}${C._stickers(s)}`;
  },
  hours(s) {
    return `<div class="dash" ${A(s.at ?? 0, "slideup")}>
      <div class="kick">${esc(s.kicker)}</div>
      <div class="big"><span data-count data-from="${s.from}" data-to="${s.to}" data-in="${s.countAt}" data-dur="${s.dur ?? 1.4}" data-dec="${s.dec ?? 1}" data-goal="${s.goal}">${Number(s.from).toFixed(s.dec ?? 1)}</span><small>/ ${s.goal} h</small></div>
      <div class="bar"><i style="width:${(s.from / s.goal) * 100}%"></i></div>
      ${(s.plus ?? []).map((p) => `<div class="plus" ${A(p.at, "pop")}>${esc(p.text)}</div>`).join("")}
    </div>${C._stickers(s)}`;
  },
  subjects(s) {
    return `<div class="dash" ${A(s.at ?? 0, "slideup")}><div class="kick">${esc(s.kicker ?? "Your tutor subjects")}</div>
      ${s.rows.map((r) => `<div class="subj"><span>${esc(r.name)}</span><span class="status" data-done="${r.approvedAt ?? ""}" data-donetext="${esc(r.approvedText ?? "✓ Approved")}">${esc(r.pending ?? "Waiting for teacher")}</span></div>`).join("")}
      ${(s.plus ?? []).map((p) => `<div class="plus" ${A(p.at, "pop")}>${esc(p.text)}</div>`).join("")}
    </div>${C._stickers(s)}`;
  },
  end(s) {
    return `<div class="endlogo"><svg viewBox="0 0 64 64"><path class="endstairs" d="M4 58 H18 V44 H32 V30 H46 V16 H60" fill="none" stroke="#3b2314" stroke-width="7" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/><circle class="d1" cx="39" cy="20" r="5" fill="#dda15e" opacity="0"/><circle class="d2" cx="53" cy="6" r="5" fill="#d954aa" opacity="0"/></svg></div>
      ${s.lines.map((l) => `<div class="two" ${A(l.at)}>${l.html}</div>`).join("")}
      <div class="endname" ${A(s.nameAt, "pop")}>Tier<span>Up</span></div>
      <div ${A(s.pillAt, "pop")}><span class="pill">${esc(s.pill ?? "Link in bio →")}</span></div>`;
  },
};

const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const back = (x) => { x = Math.min(1, Math.max(0, x)); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };

function build() {
  const S = window.STORY;
  const stage = document.getElementById("stage");
  stage.insertAdjacentHTML("beforeend", S.scenes.map((s, i) =>
    `<section class="scene ${s.bg ?? "paper"}" data-i="${i}"><div class="bg"></div><div class="content" style="${s.contentStyle ?? ""}">${C[s.type](s)}</div></section>`).join(""));
  stage.insertAdjacentHTML("beforeend", `<div id="brand">${MARK()}<b>Tier<span>Up</span></b></div><div id="cap"><span></span></div>`);
  // Confetti pieces (deterministic).
  let seed = 7; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  document.querySelectorAll(".confetti").forEach((box) => {
    box.style.cssText = "position:absolute;inset:-250px 0 0 0;pointer-events:none;opacity:1";
    box.pieces = Array.from({ length: 60 }, () => ({ x: rnd() * 1000 - 60, vy: 500 + rnd() * 700, vx: (rnd() - 0.5) * 300, r: rnd() * 720, c: ["#d954aa", "#dda15e", "#3b2314", "#f5e0c6"][Math.floor(rnd() * 4)] }));
    box.pieces.forEach((p) => { const e = document.createElement("i"); e.className = "conf"; e.style.background = p.c; box.appendChild(e); p.el = e; });
  });
  window.SCENES = [...document.querySelectorAll(".scene")].map((el) => {
    const s = S.scenes[+el.dataset.i];
    return { el, s, items: [...el.querySelectorAll("[data-in]")].filter((x) => !x.classList.contains("confetti")), types: [...el.querySelectorAll("[data-type]")], counts: [...el.querySelectorAll("[data-count]")], selects: [...el.querySelectorAll("[data-select]")], dones: [...el.querySelectorAll("[data-done]")], conf: [...el.querySelectorAll(".confetti")] };
  });
}

const at = (spec, s) => {
  if (spec === "" || spec === undefined) return Infinity;
  const m = String(spec).match(/^p(\d+)([+-][\d.]+)?$/);
  if (!m) return +spec;
  return s.phrases[+m[1] - 1].start - s.start + (m[2] ? +m[2] : 0);
};

window.renderAt = (t) => {
  const S = window.STORY;
  for (const sc of window.SCENES) {
    const { s, el } = sc;
    const local = t - s.start;
    const visible = t >= s.start - 0.2 && t < s.end;
    el.style.opacity = visible ? String(Math.min(1, (t - (s.start - 0.2)) / 0.2)) : "0";
    el.style.zIndex = visible ? "2" : "0";
    if (!visible) continue;
    for (const it of sc.items) {
      const start = at(it.dataset.in, s);
      const p = (local - start) / 0.45;
      const fx = it.dataset.fx || "rise";
      const rot = it.dataset.rot ? ` rotate(${it.dataset.rot}deg)` : "";
      let o = Math.min(1, Math.max(0, p * 1.6)), tr = "";
      if (fx === "rise") tr = `translateY(${(1 - ease(p)) * 50}px)`;
      if (fx === "slideup") tr = `translateY(${(1 - ease(p)) * 340}px)`;
      if (fx === "pop") tr = `scale(${0.6 + 0.4 * back(p)})`;
      if (fx === "slam") { const q = Math.min(1, Math.max(0, p / 0.55)); tr = `scale(${2.4 - 1.4 * back(q)})`; o = Math.min(1, q * 3); }
      if (fx === "drop") tr = `translateY(${(1 - ease(p)) * -500}px)`;
      if (fx === "drop0") tr = `translateY(${(1 - ease(p)) * -160}px)`;
      if (fx === "tap") { const k = local - start; tr = `scale(${k < 0.3 ? 1 : 1 - 0.25 * Math.sin(Math.min(1, (k - 0.3) / 0.25) * Math.PI)})`; o = k < 0 ? 0 : k > 1.6 ? Math.max(0, 1 - (k - 1.6) / 0.3) : 1; }
      if (it.dataset.out !== undefined && local >= at(it.dataset.out, s)) o = 0;
      it.style.opacity = String(o);
      it.style.transform = tr + rot;
    }
    for (const ty of sc.types) {
      const k = (local - +ty.dataset.in) / +ty.dataset.dur, txt = ty.dataset.type;
      ty.textContent = txt.slice(0, Math.max(0, Math.min(txt.length, Math.floor(k * txt.length))));
    }
    for (const c of sc.counts) {
      const k = ease((local - at(c.dataset.in, s)) / +c.dataset.dur);
      const v = +c.dataset.from + (+c.dataset.to - +c.dataset.from) * k;
      c.textContent = v.toFixed(+c.dataset.dec);
      const bar = c.closest(".dash")?.querySelector(".bar i");
      if (bar) bar.style.width = (v / +c.dataset.goal * 100) + "%";
    }
    for (const x of sc.selects) x.classList.toggle("sel", local >= at(x.dataset.select, s));
    for (const x of sc.dones) {
      const done = x.dataset.done !== "" && local >= at(x.dataset.done, s);
      if (!x.dataset.orig) x.dataset.orig = x.textContent;
      x.textContent = done ? x.dataset.donetext : x.dataset.orig;
      x.classList.toggle(x.classList.contains("btn") ? "done" : "ok", done);
    }
    for (const box of sc.conf) {
      const k = local - at(box.dataset.in, s);
      for (const p of box.pieces) {
        const show = k > 0 && k < 2.6;
        p.el.style.display = show ? "block" : "none";
        if (show) p.el.style.transform = `translate(${p.x + p.vx * k}px, ${-200 + p.vy * k + 300 * k * k}px) rotate(${p.r + 400 * k}deg)`;
      }
    }
    if (s.type === "end") {
      el.querySelector(".endstairs").setAttribute("stroke-dashoffset", String(1 - ease(local / 0.9)));
      el.querySelector(".d1").setAttribute("opacity", String(ease((local - 0.8) / 0.25)));
      el.querySelector(".d2").setAttribute("opacity", String(ease((local - 1.0) / 0.25)));
    }
  }
  const cur = S.scenes.find((s) => t >= s.start - 0.2 && t < s.end) ?? S.scenes[S.scenes.length - 1];
  const brand = document.getElementById("brand");
  const night = cur.bg === "night";
  brand.style.opacity = cur.type === "end" ? "0" : "1";
  brand.querySelector("b").style.color = night ? "#fdfbf7" : "#3b2314";
  brand.querySelector("path").setAttribute("stroke", night ? "#fdfbf7" : "#3b2314");
  const cap = document.querySelector("#cap span");
  let phrase = null;
  for (const s of S.scenes) for (const p of s.phrases) if (t >= p.start - 0.05 && t < p.end + 0.18) phrase = p;
  cap.parentElement.style.opacity = phrase ? "1" : "0";
  if (phrase) {
    cap.textContent = phrase.text;
    cap.style.transform = `scale(${0.85 + 0.15 * back((t - phrase.start + 0.05) / 0.18)})`;
  }
};

window.addEventListener("DOMContentLoaded", () => {
  build();
  window.renderAt(0);
  window.READY = true;
});
