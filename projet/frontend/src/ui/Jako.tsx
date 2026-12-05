import { useId, useRef } from "react";
import "./jako.css";

export type JakoMood = "idle" | "speaking" | "listening" | "thinking" | "sleeping" | "happy" | "alert";

/**
 * Jako, VoxCore's mascot: an African grey parrot (famous for repeating what it has heard) in a violet headset.
 * It "only repeats what it learned from your documents" — the product's guarantee, drawn as a character.
 * Pure SVG + CSS (no image files); `mood` drives eyes, beak, head and props.
 */
export default function Jako({ mood = "idle", size = 360, className = "", title = "Jako, la mascotte de VoxCore AI" }: { mood?: JakoMood; size?: number; className?: string; title?: string }) {
  const u = useId().replace(/:/g, "");
  const g = (n: string) => `${n}-${u}`;
  const phase = useRef(-(Math.random() * 5)).current; // desynchronise blinks and bobbing between Jakos on the same page
  return (
    <svg className={`jk ${className}`} data-mood={mood} style={{ ["--jk-d" as string]: `${phase.toFixed(2)}s` }} width={size} height={(size * 460) / 400} viewBox="0 0 400 460" role="img" aria-label={title}>
      <defs>
        <linearGradient id={g("body")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8E98AD" /><stop offset="1" stopColor="#6A7389" /></linearGradient>
        <linearGradient id={g("belly")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#BAC1D0" /><stop offset="1" stopColor="#9BA4B8" /></linearGradient>
        <linearGradient id={g("head")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9CA5B9" /><stop offset="1" stopColor="#838CA2" /></linearGradient>
        <linearGradient id={g("tail")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FF7A55" /><stop offset="1" stopColor="#E23A25" /></linearGradient>
        <linearGradient id={g("wood")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C58B58" /><stop offset="1" stopColor="#9A6B40" /></linearGradient>
        <linearGradient id={g("aura")} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6B4BFF" /><stop offset=".55" stopColor="#2F8CFF" /><stop offset="1" stopColor="#14D9B5" /></linearGradient>
        <radialGradient id={g("glow")} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#8A6CFF" stopOpacity=".55" /><stop offset="1" stopColor="#8A6CFF" stopOpacity="0" /></radialGradient>
      </defs>

      <ellipse className="jk-shadow" cx="200" cy="430" rx="128" ry="10" fill="#171C2B" opacity=".12" />

      <g className="jk-all">
        {/* tail feathers hang behind the perch */}
        <g className="jk-tail">
          <path d="M170 392 L162 450 C176 458 192 456 198 446 L200 392 Z" fill={`url(#${g("tail")})`} />
          <path d="M198 392 L204 454 C218 460 234 452 238 440 L226 392 Z" fill="#F2563B" />
          <path d="M214 392 L236 446 C248 440 256 428 252 412 L236 392 Z" fill="#E23A25" opacity=".9" />
        </g>
        {/* perch */}
        <g className="jk-perch">
          <rect x="44" y="398" width="312" height="22" rx="11" fill={`url(#${g("wood")})`} />
          <path d="M70 406 h40 M150 411 h56 M262 405 h46" stroke="#7E5230" strokeWidth="3" strokeLinecap="round" opacity=".5" />
        </g>

        <g className="jk-bob">
          {/* body */}
          <path className="jk-torso" d="M200 200 C272 200 306 258 302 324 C298 376 256 408 200 408 C144 408 102 376 98 324 C94 258 128 200 200 200 Z" fill={`url(#${g("body")})`} />
          <ellipse cx="200" cy="334" rx="64" ry="66" fill={`url(#${g("belly")})`} />
          <g fill="none" stroke="#fff" strokeOpacity=".32" strokeWidth="3.2" strokeLinecap="round">
            <path d="M160 300 q10 11 20 0" /><path d="M190 292 q10 11 20 0" /><path d="M220 300 q10 11 20 0" />
            <path d="M172 322 q10 11 20 0" /><path d="M208 322 q10 11 20 0" /><path d="M156 346 q10 11 20 0" /><path d="M190 350 q10 11 20 0" /><path d="M224 346 q10 11 20 0" />
          </g>
          {/* wings */}
          <g className="jk-wing-l">
            <path d="M112 252 C78 296 82 362 124 398 C138 380 148 330 146 282 Z" fill="#5E667B" />
            <path d="M108 318 q12 -6 22 4 M108 346 q12 -6 22 4" stroke="#7A8398" strokeWidth="3" fill="none" strokeLinecap="round" />
          </g>
          <g className="jk-wing-r">
            <path d="M288 252 C322 296 318 362 276 398 C262 380 252 330 254 282 Z" fill="#5E667B" />
            <path d="M292 318 q-12 -6 -22 4 M292 346 q-12 -6 -22 4" stroke="#7A8398" strokeWidth="3" fill="none" strokeLinecap="round" />
          </g>
          {/* the "core" pin: the VoxCore logo worn like a badge */}
          <g className="jk-pin">
            <circle cx="200" cy="336" r="21" fill="#5B3DF5" />
            <path d="M189 326h5.4L200 338.4V347L189 326Z" fill="#fff" />
            <path d="M200 338.4l5.6-12.4H211L200 347v-8.6Z" fill="#D2C9FF" />
          </g>
          {/* feet */}
          <g stroke="#2A2D42" strokeWidth="6.5" strokeLinecap="round" fill="none">
            <path d="M172 404 q-9 7 -15 6 M172 404 q0 11 -3 13 M172 404 q9 7 15 6" />
            <path d="M228 404 q-9 7 -15 6 M228 404 q0 11 -3 13 M228 404 q9 7 15 6" />
          </g>
        </g>

        {/* head */}
        <g className="jk-head">
          <circle cx="200" cy="150" r="96" fill={`url(#${g("head")})`} />
          <path d="M106 140 C108 82 156 54 200 54 C244 54 292 82 294 140 C262 104 138 104 106 140 Z" fill="#4A5270" opacity=".28" />
          {/* neck/ear feather tufts */}
          <g fill="none" stroke="#fff" strokeOpacity=".28" strokeWidth="3" strokeLinecap="round"><path d="M120 190 q9 9 18 0" /><path d="M262 190 q9 9 18 0" /><path d="M140 208 q9 9 18 0" /><path d="M242 208 q9 9 18 0" /></g>
          {/* the bare white face mask of the African grey */}
          <ellipse cx="158" cy="152" rx="36" ry="33" fill="#F7F3EB" />
          <ellipse cx="242" cy="152" rx="36" ry="33" fill="#F7F3EB" />
          <path d="M164 172 C182 202 218 202 236 172 C230 156 170 156 164 172 Z" fill="#F7F3EB" />
          {/* eyes */}
          <g className="jk-eyes">
            <g className="jk-eye">
              <circle cx="160" cy="148" r="16" fill="#FFE08A" />
              <circle className="jk-pupil" cx="160" cy="149" r="8.5" fill="#15182B" />
              <circle cx="164" cy="143" r="3.2" fill="#fff" />
            </g>
            <g className="jk-eye">
              <circle cx="240" cy="148" r="16" fill="#FFE08A" />
              <circle className="jk-pupil" cx="240" cy="149" r="8.5" fill="#15182B" />
              <circle cx="244" cy="143" r="3.2" fill="#fff" />
            </g>
            <ellipse className="jk-lid" cx="160" cy="148" rx="19" ry="19" fill="#F7F3EB" />
            <ellipse className="jk-lid" cx="240" cy="148" rx="19" ry="19" fill="#F7F3EB" />
          </g>
          <g className="jk-closed" fill="none" stroke="#2A2D42" strokeWidth="5" strokeLinecap="round">
            <path d="M142 150 q18 -14 36 0" className="jk-closed-happy" /><path d="M222 150 q18 -14 36 0" className="jk-closed-happy" />
            <path d="M142 148 q18 14 36 0" className="jk-closed-sleep" /><path d="M222 148 q18 14 36 0" className="jk-closed-sleep" />
          </g>
          {/* beak */}
          <g className="jk-beak">
            <g className="jk-jaw">
              <path className="jk-mouth" d="M184 198 C188 218 212 218 216 198 Z" fill="#E85B6A" />
              <path d="M182 200 C186 228 214 228 218 200 C208 209 192 209 182 200 Z" fill="#2B3050" />
            </g>
            <path d="M168 170 C166 142 234 142 232 170 C232 198 218 216 207 228 C203 234 197 234 193 228 C182 216 168 198 168 170 Z" fill="#1D2136" />
            <path d="M184 158 q16 -9 32 0" stroke="#fff" strokeOpacity=".22" strokeWidth="4.5" strokeLinecap="round" fill="none" />
            <path d="M190 196 q10 10 20 0" stroke="#000" strokeOpacity=".35" strokeWidth="3" strokeLinecap="round" fill="none" />
            <ellipse cx="189" cy="170" rx="3" ry="2.4" fill="#000" opacity=".55" /><ellipse cx="211" cy="170" rx="3" ry="2.4" fill="#000" opacity=".55" />
          </g>
          {/* headset */}
          <g className="jk-headset">
            <path d="M92 152 C84 42 316 42 308 152" fill="none" stroke="#5B3DF5" strokeWidth="12" strokeLinecap="round" />
            <path d="M92 152 C84 42 316 42 308 152" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="3" strokeLinecap="round" transform="translate(0 -2)" />
            <rect x="76" y="120" width="34" height="64" rx="16" fill="#5B3DF5" />
            <rect x="82" y="128" width="14" height="48" rx="7" fill="#7B5FFF" />
            <rect x="290" y="120" width="34" height="64" rx="16" fill="#5B3DF5" />
            <rect x="304" y="128" width="14" height="48" rx="7" fill="#7B5FFF" />
            <path d="M312 182 C312 224 276 238 244 232" fill="none" stroke="#4A2EE0" strokeWidth="6" strokeLinecap="round" />
            <circle cx="238" cy="231" r="10" fill="#1D2136" stroke="#7B5FFF" strokeWidth="4" />
          </g>
        </g>

        {/* props shown per mood */}
        <g className="jk-sound" fill="none" stroke="#14D9B5" strokeWidth="5" strokeLinecap="round">
          <path d="M258 196 q14 10 0 22" /><path d="M272 188 q24 20 0 38" />
        </g>
        <g className="jk-listen" fill="none" stroke="#5B3DF5" strokeWidth="5" strokeLinecap="round">
          <path d="M58 150 v22" /><path d="M42 142 v38" /><path d="M26 152 v18" />
        </g>
        <g className="jk-think">
          <circle cx="316" cy="70" r="7" fill="#fff" stroke="#171C2B" strokeWidth="3" /><circle cx="338" cy="44" r="11" fill="#fff" stroke="#171C2B" strokeWidth="3" />
          <g fill="#171C2B"><circle cx="318" cy="22" r="3.4" className="jk-dot d1" /><circle cx="332" cy="22" r="3.4" className="jk-dot d2" /><circle cx="346" cy="22" r="3.4" className="jk-dot d3" /></g>
          <rect x="296" y="4" width="68" height="36" rx="18" fill="#fff" stroke="#171C2B" strokeWidth="3" />
          <g fill="#171C2B"><circle cx="318" cy="22" r="3.6" className="jk-dot d1" /><circle cx="332" cy="22" r="3.6" className="jk-dot d2" /><circle cx="346" cy="22" r="3.6" className="jk-dot d3" /></g>
        </g>
        <g className="jk-zz" fill="#5B3DF5" fontFamily="Bricolage Grotesque Variable, sans-serif" fontWeight="700">
          <text x="296" y="64" fontSize="46" className="z1">z</text><text x="322" y="38" fontSize="38" className="z2">z</text><text x="344" y="16" fontSize="30" className="z3">z</text>
        </g>
        <g className="jk-spark" fill="#FFC93C">
          <path d="M338 96 l5 12 l12 5 l-12 5 l-5 12 l-5 -12 l-12 -5 l12 -5 z" /><path d="M64 78 l4 9 l9 4 l-9 4 l-4 9 l-4 -9 l-9 -4 l9 -4 z" />
        </g>
      </g>
    </svg>
  );
}

/** Map an OrbState ("idle"|"listening"|"speaking"|"thinking"|"off") to a Jako mood. */
export function orbMood(state: string): JakoMood {
  return state === "off" ? "sleeping" : (state as JakoMood);
}
