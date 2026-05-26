export const injectedScript = `
(function () {
  "use strict";
  
  if (window.__dualSubActive) return;
  window.__dualSubActive = true;

  const POLL_MS = 200;
  let sourceLang = "auto";
  let targetLang = "en";
  let lastOriginal = "";
  let translating = false;
  const cache = new Map();

  // ── 1. RECEIVE MESSAGES FROM REACT NATIVE ──────────────────────────────
  window.__dualSubReceive = function (msg) {
    if (msg.type === "SETTINGS") {
      sourceLang = msg.sourceLang;
      targetLang = msg.targetLang;
      cache.clear();
      lastOriginal = "";
    }
    if (msg.type === "TRANSLATION_RESULT") {
      if (msg.translated) {
        cache.set(msg.cacheKey, msg.translated);
        if (msg.original === lastOriginal) {
           const tgtEl = document.getElementById("ds-tgt");
           if (tgtEl) tgtEl.textContent = msg.translated;
        }
      }
      translating = false;
    }
  };

  function toRN(obj) {
    try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(obj)); } catch(e) {}
  }

  // ── 2. HIDE NATIVE SUBTITLES VISUALLY ──────────────────────────────────
  function enforceCSS() {
    if (!document.getElementById("ds-style")) {
      const st = document.createElement("style");
      st.id = "ds-style";
      st.textContent = \`
        /* Make native subtitles invisible but leave them in the DOM to read */
        .caption-window, .ytp-caption-window-container, .ytm-caption-window-container,
        .ytp-caption-segment, .ytm-caption-segment, .player-timedtext, .captions-text {
          opacity: 0.001 !important; 
          pointer-events: none !important;
        }
      \`;
      document.documentElement.appendChild(st);
    }
  }

  // ── 3. CREATE & POSITION OVERLAY SAFELY ────────────────────────────────
  function enforceOverlay() {
    let overlay = document.getElementById("ds-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "ds-overlay";
      
      Object.assign(overlay.style, {
        zIndex: "2147483647", textAlign: "center",
        pointerEvents: "none", padding: "8px 16px", borderRadius: "8px",
        background: "rgba(0,0,0,0.85)", display: "none", width: "90vw", maxWidth: "600px",
        left: "50%", transform: "translateX(-50%)"
      });
      
      const srcEl = document.createElement("div");
      srcEl.id = "ds-src";
      Object.assign(srcEl.style, {
        fontFamily: "system-ui,Arial,sans-serif", fontSize: "18px",
        fontWeight: "700", color: "#FFD700", lineHeight: "1.35",
        textShadow: "0 2px 8px rgba(0,0,0,1)", whiteSpace: "pre-wrap",
      });
      
      const tgtEl = document.createElement("div");
      tgtEl.id = "ds-tgt";
      Object.assign(tgtEl.style, {
        fontFamily: "system-ui,Arial,sans-serif", fontSize: "14px",
        fontWeight: "400", color: "#FFFFFF", lineHeight: "1.35",
        textShadow: "0 1px 6px rgba(0,0,0,1)", marginTop: "4px", whiteSpace: "pre-wrap",
      });
      
      overlay.appendChild(srcEl);
      overlay.appendChild(tgtEl);
    }

    const video = document.querySelector("video");
    const fsElement = document.fullscreenElement || document.webkitFullscreenElement;

    if (fsElement) {
      // IN FULLSCREEN: Pin to the bottom of the fullscreen element
      overlay.style.position = "fixed";
      overlay.style.top = "auto";
      overlay.style.bottom = "10%";
      if (overlay.parentElement !== fsElement) fsElement.appendChild(overlay);
    } else {
      // NORMAL MODE: Pin perfectly to the bottom edge of the video
      overlay.style.position = "fixed";
      if (video) {
        const r = video.getBoundingClientRect();
        let topPx = r.bottom - 90; // Exactly 90px above the bottom of the video frame
        if (topPx < r.top + 20) topPx = r.top + 20; // Safe clamp
        
        overlay.style.top = topPx + "px";
        overlay.style.bottom = "auto";
      } else {
        // Fallback if video isn't found
        overlay.style.top = "auto";
        overlay.style.bottom = "12%";
      }
      
      // Keep it safely at the absolute root of the document
      if (overlay.parentElement !== document.documentElement) {
        document.documentElement.appendChild(overlay);
      }
    }

    return overlay;
  }

  // ── 4. EXTRACT TEXT ────────────────────────────────────────────────────
  function readCurrentSubtitle() {
    const selectors = [
      ".ytp-caption-segment", ".ytm-caption-segment", 
      ".caption-window", ".ytm-caption-window-container",
      ".player-timedtext-text-container", ".player-timedtext"
    ];

    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) {
        let combined = "";
        els.forEach(e => {
          if (!combined.includes(e.textContent.trim())) {
             combined += " " + e.textContent.trim();
          }
        });
        if (combined.trim()) return combined.replace(/\\s+/g, " ").trim();
      }
    }
    return "";
  }

  // ── 5. THE LOOP ────────────────────────────────────────────────────────
  function tick() {
    enforceCSS();
    const overlay = enforceOverlay();
    
    const original = readCurrentSubtitle();
    if (!original) { 
      overlay.style.display = "none"; 
      lastOriginal = ""; 
      return; 
    }
    
    if (original === lastOriginal) return;
    lastOriginal = original;
    
    const srcEl = document.getElementById("ds-src");
    const tgtEl = document.getElementById("ds-tgt");
    const cacheKey = original + "__" + sourceLang + "__" + targetLang;
    
    if (cache.has(cacheKey)) { 
      if (srcEl) srcEl.textContent = original;
      if (tgtEl) tgtEl.textContent = cache.get(cacheKey);
      overlay.style.display = "block";
    } else {
      if (srcEl) srcEl.textContent = original;
      if (tgtEl) tgtEl.textContent = "…";
      overlay.style.display = "block";
      translating = true;
      toRN({ type: "TRANSLATE", original, cacheKey, sourceLang, targetLang });
    }
  }

  toRN({ type: "READY", platform: "Initialized" });
  setInterval(tick, POLL_MS);

})();
true;
`;