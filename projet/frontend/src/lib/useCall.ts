/**
 * One hook for every live call surface: the in-app studio (authenticated, shows sources/flags) and the public
 * call link (anonymous, sees only what a caller should see).
 *
 * Voice: when RodiumAi is configured (VOXCORE_RODIUM_API_KEY), STT and TTS go through the server
 * (/v1/audio/transcriptions, /v1/audio/speech) — real models; otherwise the browser's Web Speech API
 * is used as a fallback, so a call always works. The server owns every decision either way.
 *
 *   const call = useCall({ mode: "public", slug })        // /appel/:slug
 *   const call = useCall({ mode: "studio", token })       // in-app test
 *   call.start({ callerName })  → phase: ringing → live → ended
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, sttBlob, ttsBlob, voiceCaps, wsPublicUrl, wsStudioUrl } from "./api";
import type { Agent, Call, Source, VoiceCaps } from "./types";

export type CallPhase = "idle" | "ringing" | "connecting" | "live" | "ended";
export type Msg = { id: number; role: "agent" | "caller"; text: string; sources?: Source[]; flag?: string | null; action?: string; latency?: number; mode?: string; interrupted?: boolean };
export type Handoff = { number: string; reason?: string; context?: string };
export type PublicResult = { outcome?: string; callback?: boolean } | null;

/* eslint-disable @typescript-eslint/no-explicit-any */
const SR: any = typeof window !== "undefined" ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
export const speechSupported = !!SR;
const RATE: Record<string, number> = { lent: 0.85, naturel: 1, rapide: 1.18 };

function frVoice(): SpeechSynthesisVoice | undefined {
  const vs = window.speechSynthesis?.getVoices() ?? [];
  return vs.find((v) => v.lang.toLowerCase().startsWith("fr") && /google|natural|online/i.test(v.name)) ?? vs.find((v) => v.lang.toLowerCase().startsWith("fr"));
}

/** Classic two-burst ringback, synthesised (no audio file). Resolves when finished. */
export function playRingback(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AC();
      const t0 = ctx.currentTime + 0.05;
      [0, 1.5].forEach((off) => {
        for (const f of [425, 450]) {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.frequency.value = f;
          g.gain.setValueAtTime(0, t0 + off);
          g.gain.linearRampToValueAtTime(0.035, t0 + off + 0.05);
          g.gain.setValueAtTime(0.035, t0 + off + 1.1);
          g.gain.linearRampToValueAtTime(0, t0 + off + 1.2);
          o.connect(g).connect(ctx.destination);
          o.start(t0 + off);
          o.stop(t0 + off + 1.25);
        }
      });
      setTimeout(() => { ctx.close(); resolve(); }, 2900);
    } catch {
      setTimeout(resolve, 1800);
    }
  });
}

// Seuils d'écoute selon la sensibilité choisie (le mode "calme" filtre les bruits ambiants).
const SENS = {
  calme: { voicedRms: 0.028, minVoiceMs: 400, silenceMs: 1000 },
  normal: { voicedRms: 0.016, minVoiceMs: 200, silenceMs: 800 },
  actif: { voicedRms: 0.01, minVoiceMs: 120, silenceMs: 600 },
} as const;

export function useCall(opts: { mode: "studio"; token: string } | { mode: "public"; slug: string; ring?: boolean }) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [agent, setAgent] = useState<Pick<Agent, "agent_name" | "rate" | "voice"> | null>(null);
  const [secs, setSecs] = useState(0);
  const [mic, setMic] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [barge, setBarge] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [interim, setInterim] = useState("");
  const [err, setErr] = useState("");
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [summary, setSummary] = useState<Call | null>(null); // studio only
  const [result, setResult] = useState<PublicResult>(null); // public only
  const [srvVoice, setSrvVoice] = useState(false); // RodiumAi STT/TTS wired
  // Sensibilité du micro : "calme" évite que l'agent entende des bruits ambiants (faux départs).
  type Sens = "calme" | "normal" | "actif";
  const [sens, _setSens] = useState<Sens>(() => ((localStorage.getItem("voxcore.mic.sens") as Sens) || "normal"));
  const sensRef = useRef<Sens>(sens);
  const setSens = useCallback((s: Sens) => {
    sensRef.current = s; _setSens(s);
    try { localStorage.setItem("voxcore.mic.sens", s); } catch { /* noop */ }
  }, []);
  const segVoicedMs = useRef(0); // durée de parole réelle du segment en cours (VAD)
  const segStartMs = useRef(0);  // début wall du segment en cours

  const ws = useRef<WebSocket | null>(null);
  const rec = useRef<any>(null);
  const capsRef = useRef<VoiceCaps | null>(null);
  const mrRef = useRef<MediaRecorder | null>(null);
  const mrChunks = useRef<Blob[]>([]);
  const mrStream = useRef<MediaStream | null>(null);
  const vadRef = useRef<number | undefined>(undefined);
  const vadCtxRef = useRef<AudioContext | null>(null);
  const srvAudio = useRef<HTMLAudioElement | null>(null);
  const streaming = useRef(false);       // an agent_delta stream is in progress
  const streamBuf = useRef("");           // partial sentence of the streamed answer
  const ttsQueue = useRef<string[]>([]);  // sentences waiting for server TTS
  const ttsBusy = useRef(false);
  const ttsDoneCbs = useRef<Array<() => void>>([]); // callbacks à exécuter quand la file est vide
  const serverVoiceRef = useRef(false);   // voix serveur configurée pour cet appel : ne JAMAIS mélanger avec la voix du navigateur
  const micRef = useRef(false);
  const speakingRef = useRef(false);
  const bargeRef = useRef(false);
  const voiceRef = useRef(true);
  const rateRef = useRef("naturel");
  const timbreRef = useRef("");
  const phaseRef = useRef<CallPhase>("idle");
  const endAfterSpeech = useRef(false);
  const id = useRef(0);
  const startedAt = useRef(0);
  const lastUtt = useRef<SpeechSynthesisUtterance | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const setPh = (p: CallPhase) => { phaseRef.current = p; setPhase(p); };
  useEffect(() => void (micRef.current = mic), [mic]);
  useEffect(() => void (bargeRef.current = barge), [barge]);
  useEffect(() => void (voiceRef.current = voiceOn), [voiceOn]);
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => setSecs(Math.floor((Date.now() - startedAt.current) / 1000)), 500);
    return () => clearInterval(t);
  }, [phase]);

  const send = useCallback((o: object) => ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify(o)), []);
  const publicSlug = () => (optsRef.current.mode === "public" ? optsRef.current.slug : undefined);
  const stopVad = useCallback(() => {
    if (vadRef.current) { window.clearInterval(vadRef.current); vadRef.current = undefined; }
    if (vadCtxRef.current) { vadCtxRef.current.close().catch(() => {}); vadCtxRef.current = null; }
  }, []);

  const stopRec = useCallback(() => {
    stopVad();
    try { rec.current?.abort(); } catch { /* already stopped */ }
    rec.current = null;
    const mr = mrRef.current;
    if (mr && mr.state !== "inactive") { try { mr.stop(); } catch { /* noop */ } }
    mrStream.current?.getTracks().forEach((t) => t.stop());
    mrStream.current = null; mrRef.current = null;
    setInterim("");
  }, [stopVad]);

  const hangUp = useCallback(() => {
    micRef.current = false; setMic(false); stopRec();
    window.speechSynthesis?.cancel(); srvAudio.current?.pause(); srvAudio.current = null;
    speakingRef.current = false; setSpeaking(false);
    if (ws.current?.readyState === WebSocket.OPEN) send({ type: "end" });
    else if (phaseRef.current === "ringing" || phaseRef.current === "connecting") { ws.current?.close(); setPh("idle"); }
  }, [send, stopRec]);

  const userSays = useCallback((t: string) => {
    const clean = t.trim();
    if (!clean || phaseRef.current !== "live") return;
    setMsgs((m) => [...m, { id: ++id.current, role: "caller", text: clean }]);
    setThinking(true);
    send({ type: "user", text: clean });
  }, [send]);

  // Barge-in : l'utilisateur reprend la parole pendant que l'agent parle -> on coupe
  // la voix (serveur OU navigateur), on marque le message interrompu, on notifie le serveur.
  const interruptAgent = useCallback(() => {
    if (!speakingRef.current || !bargeRef.current || phaseRef.current !== "live") return;
    window.speechSynthesis?.cancel();
    if (srvAudio.current) { srvAudio.current.pause(); srvAudio.current = null; }
    speakingRef.current = false; setSpeaking(false);
    setMsgs((m) => m.map((x, i) => (i === m.length - 1 && x.role === "agent" ? { ...x, interrupted: true } : x)));
    send({ type: "barge_in" });
  }, [send]);
  const interruptRef = useRef(interruptAgent);
  interruptRef.current = interruptAgent;

  const startRec = useCallback(() => {
    if (!micRef.current) return;
    // Server voice (Deepgram/RodiumAi STT) preferred when available: MediaRecorder -> /v1/listen.
    if (capsRef.current?.stt && typeof MediaRecorder !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      if (mrRef.current) return;
      navigator.mediaDevices
        .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .then((stream) => {
          if (!micRef.current) { stream.getTracks().forEach((t) => t.stop()); return; }
          mrStream.current = stream;

          // One MediaRecorder per utterance: the VAD below stops it at end-of-speech, onstop uploads
          // the slice to the STT endpoint, then a fresh recorder starts (MediaRecorder can't restart).
          function startServerMr() {
            const s = mrStream.current;
            if (!s || !micRef.current) return;
            mrChunks.current = [];
            segVoicedMs.current = 0;
            segStartMs.current = performance.now();
            const mr = new MediaRecorder(s);
            mr.ondataavailable = (e) => { if (e.data.size) mrChunks.current.push(e.data); };
            mr.onstop = async () => {
              const blob = new Blob(mrChunks.current, { type: mr.mimeType || "audio/webm" });
              mrChunks.current = [];
              mrRef.current = null;
              // Quoi qu'il arrive, on relance l'écoute : un segment ignoré ne doit JAMAIS
              // couper la chaîne (sinon plus aucune transcription jusqu'à la fin de l'appel).
              const restart = () => {
                if (micRef.current && phaseRef.current === "live" && mrStream.current && !speakingRef.current) startServerMr();
              };
              if (!blob.size || phaseRef.current !== "live") { restart(); return; }
              // Bruit bref (ni parole détectée ni durée significative) : ignoré, mais on continue
              // d'écouter. Un segment long est toujours envoyé : c'est le STT qui tranche.
              const wallMs = performance.now() - segStartMs.current;
              if (segVoicedMs.current < 150 && wallMs < 1000) { restart(); return; }
              try {
                const r = await sttBlob(blob, publicSlug());
                // Transcription peu fiable (ligne bruitée) : on ne l'envoie PAS à l'agent,
                // on demande une reformulation à la place.
                if (r.confidence !== null && r.confidence < 0.55) {
                  if (r.text) setInterim(`« ${r.text} » — je n'ai pas bien saisi, pouvez-vous répéter ?`);
                  else setInterim("Je n'ai pas bien saisi — pouvez-vous répéter ?");
                  restart();
                  return;
                }
                if (!r.text.trim()) {
                  setInterim("Je ne vous ai pas bien entendu — rapprochez-vous du micro ou parlez plus fort.");
                  restart();
                  return;
                }
                if (r.text) userSays(r.text);
              } catch {
                // Server STT down: latch it off for the rest of the call and fall back to the
                // browser's Web Speech recognition instead of losing voice input.
                if (capsRef.current) capsRef.current = { ...capsRef.current, stt: false };
                setSrvVoice(!!(capsRef.current?.stt || capsRef.current?.tts));
                stopVad();
                if (SR && micRef.current && phaseRef.current === "live") startRec();
                else setErr("La reconnaissance vocale est indisponible : écrivez votre message.");
                return;
              }
              if (micRef.current && phaseRef.current === "live" && mrStream.current && !speakingRef.current) startServerMr();
            };
            mrRef.current = mr;
            mr.start(400);
          }

          // Simple VAD: cut the current slice after ~0.8 s of silence once speech was heard
          // (or after 6 s of continuous audio), so user speech is uploaded without waiting for the agent.
          function startVad(s: MediaStream) {
            stopVad();
            try {
              const Ctx = window.AudioContext || (window as any).webkitAudioContext;
              const ctx: AudioContext = new Ctx();
              vadCtxRef.current = ctx;
              const an = ctx.createAnalyser();
              an.fftSize = 512;
              ctx.createMediaStreamSource(s).connect(an);
              const buf = new Float32Array(an.fftSize);
              let voiced = false, lastVoice = 0, segStart = performance.now(), bargeSince = 0, voicedMs = 0;
              vadRef.current = window.setInterval(() => {
                const p = SENS[sensRef.current];
                an.getFloatTimeDomainData(buf);
                let sum = 0;
                for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
                const rms = Math.sqrt(sum / buf.length);
                const now = performance.now();
                if (rms > p.voicedRms) { voiced = true; lastVoice = now; voicedMs += 150; segVoicedMs.current = voicedMs; }
                // Barge-in : voix forte et soutenue (>250 ms) pendant que l'agent parle -> on l'interrompt
                if (speakingRef.current && bargeRef.current && rms > 0.05) {
                  if (!bargeSince) bargeSince = now;
                  if (now - bargeSince > 250) { bargeSince = 0; interruptRef.current?.(); }
                } else bargeSince = 0;
                const mr = mrRef.current;
                // On ne découpe que si la parole dure assez longtemps (évite les bruits brefs)
                if (mr && mr.state !== "inactive" && ((voiced && now - lastVoice > p.silenceMs && voicedMs >= p.minVoiceMs) || now - segStart > 6000)) {
                  segStart = now; voiced = false; voicedMs = 0; segVoicedMs.current = 0;
                  try { mr.stop(); } catch { /* noop */ }
                }
              }, 150);
            } catch { /* VAD is best-effort; slices still upload on agent speech */ }
          }

          startServerMr();
          startVad(stream);
        })
        .catch(() => setErr("Accès au micro refusé. Autorisez-le dans le navigateur, ou écrivez votre message."));
      return;
    }
    if (!SR || rec.current) return;
    const r = new SR();
    r.lang = "fr-FR"; r.interimResults = true; r.continuous = false;
    r.onspeechstart = () => {
      interruptRef.current?.();
    };
    r.onresult = (e: any) => {
      let fin = "", tmp = "";
      for (let i = e.resultIndex; i < e.results.length; i++) (e.results[i].isFinal ? (fin += e.results[i][0].transcript) : (tmp += e.results[i][0].transcript));
      setInterim(tmp);
      if (fin) { setInterim(""); userSays(fin); }
    };
    r.onerror = (e: any) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { setErr("Accès au micro refusé. Autorisez-le dans le navigateur, ou écrivez votre message."); micRef.current = false; setMic(false); }
    };
    r.onend = () => {
      rec.current = null; setInterim("");
      if (micRef.current && phaseRef.current === "live" && (!speakingRef.current || bargeRef.current)) setTimeout(startRec, 150);
    };
    rec.current = r;
    try { r.start(); } catch { rec.current = null; }
  }, [send, userSays]);

  // TTS serveur avec une reprise : si la voix serveur est configurée mais qu'un morceau échoue,
  // on retente une fois avant de conclure (le fallback navigateur n'est jamais utilisé dans ce cas).
  const ttsOnce = useCallback(async (t: string): Promise<Blob | null> => {
    const b = await ttsBlob(t, publicSlug(), timbreRef.current);
    if (b || !serverVoiceRef.current) return b;
    await new Promise((r) => setTimeout(r, 350));
    return ttsBlob(t, publicSlug(), timbreRef.current);
  }, []);

  // Sentence-by-sentence server TTS playback: each sentence is synthesised and played while the
  // LLM is still generating the next one — that is what makes the call feel realtime.
  const playTtsQueue = useCallback((done?: () => void) => {
    if (done) ttsDoneCbs.current.push(done);
    const drain = () => { const cbs = ttsDoneCbs.current.splice(0); for (const cb of cbs) { try { cb(); } catch { /* noop */ } } };
    if (!voiceRef.current) { drain(); return; }
    // Ne JAMAIS shift avant ce test : une phrase retirée puis abandonnée était perdue
    // (l'agent commençait sa réponse et abandonnait le reste).
    if (ttsBusy.current) return; // la lecture en cours chaînera la suite via fin()
    const next = ttsQueue.current.shift();
    if (!next) { drain(); return; }
    ttsBusy.current = true;
    ttsOnce(next).then((blob) => {
      ttsBusy.current = false;
      if (!voiceRef.current) { playTtsQueue(); return; }
      if (!blob) {
        // Voix serveur prévue mais morceau indisponible : on saute le morceau plutôt que de
        // basculer sur la voix du navigateur au milieu de la réponse (mélange de voix inaudible).
        if (serverVoiceRef.current) { playTtsQueue(); return; }
        speakFallback(next, () => playTtsQueue()); return;
      }
      try {
        srvAudio.current?.pause();
        const a = new Audio(URL.createObjectURL(blob));
        a.playbackRate = RATE[rateRef.current] ?? 1;
        srvAudio.current = a;
        speakingRef.current = true; setSpeaking(true); if (!bargeRef.current) stopRec();
        const fin = () => {
          if (srvAudio.current !== a) return;
          speakingRef.current = false; setSpeaking(false);
          playTtsQueue();
          if (micRef.current && phaseRef.current === "live") startRec();
        };
        a.onended = fin; a.onerror = fin;
        a.play().catch(fin);
      } catch {
        if (serverVoiceRef.current) playTtsQueue(); else speakFallback(next, () => playTtsQueue());
      }
    }).catch(() => { ttsBusy.current = false; playTtsQueue(); });
  }, [stopRec, startRec, ttsOnce]);

  const enqueueTts = useCallback((sentence: string) => {
    ttsQueue.current.push(sentence);
    playTtsQueue();
  }, [playTtsQueue]);

  const speak = useCallback((t: string, then?: () => void) => {
    if (!voiceRef.current) { then?.(); return; }
    // Server voice (RodiumAi TTS) preferred when available; browser Web Speech only when no server voice at all.
    if (serverVoiceRef.current) {
      ttsOnce(t).then((blob) => {
        if (!voiceRef.current) { then?.(); return; }
        if (!blob) { then?.(); return; } // voix serveur en panne : on ne mélange pas avec la voix du navigateur
        try {
          srvAudio.current?.pause();
          const a = new Audio(URL.createObjectURL(blob));
          a.playbackRate = RATE[rateRef.current] ?? 1;
          srvAudio.current = a;
          speakingRef.current = true; setSpeaking(true); if (!bargeRef.current) stopRec();
          const done = () => {
            if (srvAudio.current !== a) return;
            speakingRef.current = false; setSpeaking(false);
            then?.();
            if (micRef.current && phaseRef.current === "live") startRec();
          };
          a.onended = done; a.onerror = done;
          a.play().catch(() => done());
        } catch {
          if (serverVoiceRef.current) then?.(); else speakFallback(t, then);
        }
      });
      return;
    }
    speakFallback(t, then);
  }, [startRec, stopRec, ttsOnce]);

  const speakFallback = useCallback((t: string, then?: () => void) => {
    const synth = window.speechSynthesis;
    if (!synth) { then?.(); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(t);
    lastUtt.current = u;
    u.lang = "fr-FR"; u.rate = RATE[rateRef.current] ?? 1;
    const v = frVoice(); if (v) u.voice = v;
    u.onstart = () => { speakingRef.current = true; setSpeaking(true); if (!bargeRef.current) stopRec(); };
    const done = () => {
      if (lastUtt.current !== u) return;
      if (!speakingRef.current && !endAfterSpeech.current) return;
      speakingRef.current = false; setSpeaking(false);
      then?.();
      if (micRef.current && phaseRef.current === "live") startRec();
    };
    u.onend = done; u.onerror = done;
    synth.speak(u);
  }, [startRec, stopRec]);

  const start = useCallback(async (o: { callerName?: string } = {}) => {
    setErr(""); setMsgs([]); setSummary(null); setResult(null); setHandoff(null); setSecs(0); endAfterSpeech.current = false;
    capsRef.current = (await voiceCaps())?.voice ?? null; // RodiumAi voice wired?
    serverVoiceRef.current = !!capsRef.current?.tts; // une seule voix pour tout l'appel : serveur si dispo, navigateur sinon — jamais les deux
    setSrvVoice(!!(capsRef.current?.stt || capsRef.current?.tts));
    const cur = optsRef.current;
    try {
      if (cur.mode === "studio") {
        const a = await api<Agent>("/agent");
        setAgent({ agent_name: a.agent_name, rate: a.rate, voice: a.voice }); rateRef.current = a.rate; timbreRef.current = a.voice || "";
      } else {
        const info = await api<{ agent_name: string; available: boolean; reason: string | null }>(`/public/call/${cur.slug}`, { auth: false });
        if (!info.available) { setErr(info.reason || "Ce lien n'est pas disponible."); return; }
        setAgent({ agent_name: info.agent_name, rate: "naturel", voice: (info as { voice?: string }).voice || "" }); timbreRef.current = (info as { voice?: string }).voice || "";
      }
    } catch (e) { setErr((e as Error).message); return; }
    if (cur.mode === "public" && cur.ring !== false) {
      setPh("ringing");
      await playRingback();
      if (phaseRef.current !== "ringing") return; // caller hung up while it was ringing
    }
    setPh("connecting");
    const sock = new WebSocket(cur.mode === "studio" ? wsStudioUrl(cur.token) : wsPublicUrl(cur.slug));
    ws.current = sock;
    sock.onopen = () => send({ type: "start", ...(o.callerName ? { caller_name: o.callerName } : {}) });
    sock.onerror = () => { setErr("Connexion impossible pour le moment."); setPh("idle"); };
    sock.onclose = () => {
      if (phaseRef.current === "connecting") { setErr("Cet appel n'a pas pu aboutir (lien indisponible ou trop d'appels en cours)."); setPh("idle"); }
      else if (phaseRef.current === "live") { setErr("La connexion a été interrompue."); setPh("ended"); stopRec(); window.speechSynthesis?.cancel(); srvAudio.current?.pause(); }
    };
    sock.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === "ready") {
        startedAt.current = Date.now(); setPh("live");
        setMsgs([{ id: ++id.current, role: "agent", text: m.greeting }]);
        speak(m.greeting);
        if (SR || capsRef.current?.stt) { setMic(true); micRef.current = true; if (!voiceRef.current) startRec(); }
      } else if (m.type === "agent_delta") {
        // Realtime: the LLM answer streams in — show it live and speak each sentence as it completes.
        setThinking(false); // dès le premier morceau, on passe de « réflexion » à réponse en direct
        streamBuf.current += m.text;
        const was = streaming.current;
        streaming.current = true;
        const delta = m.text;
        setMsgs((x) => {
          const last = x[x.length - 1];
          if (was && last && last.role === "agent") return [...x.slice(0, -1), { ...last, text: last.text + delta }];
          return [...x, { id: ++id.current, role: "agent", text: delta }];
        });
        let rest = streamBuf.current;
        const parts = rest.split(/(?<=[.!?…])\s+/);
        streamBuf.current = parts.pop() || "";
        // Long sentences are also cut on commas/colons so the first audio chunk starts sooner.
        const ready: string[] = [];
        for (const p of parts) {
          if (p.length > 90) ready.push(...p.split(/(?<=[,;:—])\s+/));
          else ready.push(p);
        }
        ready.filter((p) => p.trim().length > 1).forEach(enqueueTts);
      } else if (m.type === "agent") {
        setThinking(false);
        const wasStreaming = streaming.current;
        streaming.current = false;
        const tail = streamBuf.current.trim();
        streamBuf.current = "";
        if (tail) enqueueTts(tail);
        setMsgs((x) => {
          const last = x[x.length - 1];
          if (wasStreaming && last && last.role === "agent") return [...x.slice(0, -1), { ...last, text: m.text, sources: m.sources, flag: m.flag, action: m.action, latency: m.latency_ms, mode: m.mode }];
          return [...x, { id: ++id.current, role: "agent", text: m.text, sources: m.sources, flag: m.flag, action: m.action, latency: m.latency_ms, mode: m.mode }];
        });
        if (m.end) endAfterSpeech.current = true;
        if (wasStreaming) playTtsQueue(() => { if (endAfterSpeech.current) hangUp(); });
        else speak(m.text, () => { if (endAfterSpeech.current) hangUp(); });
        if (m.end && !voiceRef.current) setTimeout(hangUp, 2500);
      } else if (m.type === "handoff") {
        setHandoff({ number: m.number, reason: m.reason, context: m.context });
      } else if (m.type === "summary") {
        if (m.call) setSummary(m.call.id ? m.call : null);
        if (m.result !== undefined) setResult(m.result);
        setPh("ended"); sock.close();
      } else if (m.type === "timeout") {
        setErr("La durée maximale d'un appel est atteinte."); hangUp();
      }
    };
  }, [hangUp, send, speak, startRec, stopRec]);

  useEffect(() => () => {
    micRef.current = false; phaseRef.current = "ended";
    try { rec.current?.abort(); } catch { /* noop */ }
    mrStream.current?.getTracks().forEach((t) => t.stop());
    window.speechSynthesis?.cancel(); srvAudio.current?.pause(); ws.current?.close();
  }, []);

  const toggleMic = () => {
    if (mic) { setMic(false); micRef.current = false; stopRec(); }
    else { setMic(true); micRef.current = true; if (!speakingRef.current || bargeRef.current) startRec(); }
  };
  const sendText = (t: string) => { window.speechSynthesis?.cancel(); if (srvAudio.current) { srvAudio.current.pause(); srvAudio.current = null; } speakingRef.current = false; setSpeaking(false); userSays(t); };
  const muteVoice = (on: boolean) => { setVoiceOn(on); if (!on) { window.speechSynthesis?.cancel(); setSpeaking(false); speakingRef.current = false; } };

  const orb = speaking ? "speaking" : thinking ? "thinking" : phase === "live" ? (mic ? "listening" : "idle") : phase === "ringing" || phase === "connecting" ? "thinking" : "off";
  return { phase, msgs, agent, secs, mic, voiceOn, barge, speaking, thinking, interim, err, handoff, summary, result, srvVoice, sens, setSens, orb: orb as import("../ui").OrbState, speechSupported: !!SR, start, hangUp, sendText, toggleMic, setVoiceOn: muteVoice, setBarge };
}
