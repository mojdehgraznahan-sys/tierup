import { ImageResponse } from "next/og";
import { independentPathEnabled } from "@/server/policies/rules";

// The link-preview card: the logo on cream, no people (public-site handoff, prompt 3).
export const alt = "TierUp: learn it from someone who just aced it";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#FDFBF7", color: "#3B2314" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <svg width="120" height="120" viewBox="0 0 64 64">
            <path d="M4 58 H18 V44 H32 V30 H46 V16 H60" fill="none" stroke="#3B2314" strokeWidth="7" />
            <circle cx="53" cy="6" r="5" fill="#D954AA" />
            <circle cx="39" cy="20" r="5" fill="#DDA15E" />
          </svg>
          <div style={{ display: "flex", fontSize: 96, fontWeight: 800, letterSpacing: -2 }}>
            Tier<span style={{ color: "#D954AA" }}>Up</span>
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 64, fontWeight: 800, lineHeight: 1.05, maxWidth: 900 }}>Learn it from someone who just aced it.</div>
        <div style={{ display: "flex", gap: 16, fontSize: 28 }}>
          <span style={{ background: "#DDA15E", padding: "8px 16px", borderRadius: 4 }}>School path · Free</span>
          {independentPathEnabled() && (
            <span style={{ background: "#9B2D75", color: "#FDFBF7", padding: "8px 16px", borderRadius: 4 }}>Independent path · Online or library</span>
          )}
        </div>
      </div>
    ),
    size,
  );
}
