// ==UserScript==
// @name         DOMARCHIA iframe identity probe
// @namespace    DOMARCHIA
// @version      0.0.1
// @description  One-shot probe: frame sees top, frame replies via source, top sees frame, port fallback.
// @license      Apache-2.0
// @match        http://127.0.0.1:18764/*
// @match        http://127.0.0.1:18765/*
// @sandbox      DOM
// @inject-into  content
// @run-at       document-end
// @grant        GM.getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// ==/UserScript==

(function () {
  "use strict";

  var RUN = "manual";
  try {
    RUN = new URL(location.href).searchParams.get("run") || "manual";
  } catch (error) {
    // keep the fallback
  }

  var REPORT_URL = "http://127.0.0.1:18764/report";

  function report(payload) {
    payload.run = RUN;
    payload.at = Date.now();
    var text = JSON.stringify(payload);
    try {
      console.log("DOMARCHIA_PROBE " + text);
    } catch (error) {
      // console may be wrapped; never let logging break the probe
    }
    try {
      fetch(REPORT_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain" },
        body: text,
      });
    } catch (error) {
      // the runner also reads the console line when fetch is unavailable
    }
  }

  function worldInfo() {
    var info = {
      world: "unknown",
      href: "",
      isTop: false,
      directPageMarker: false,
      wrappedPageMarker: false,
      hasWrappedJSObject: false,
      wrappedDiffers: false,
      hasUnsafeWindow: false,
      hasExportFunction: false,
      hasCloneInto: false,
      hasGMInfo: false,
      hasGM: false,
    };
    try {
      info.href = String(location.href);
    } catch (error) {}
    try {
      info.isTop = window.top === window.self;
    } catch (error) {}
    try {
      info.directPageMarker = typeof window.__domarchiaProbePage !== "undefined";
    } catch (error) {}
    try {
      info.hasWrappedJSObject = typeof window.wrappedJSObject !== "undefined";
      info.wrappedDiffers = !!window.wrappedJSObject && window.wrappedJSObject !== window;
      info.wrappedPageMarker =
        !!window.wrappedJSObject && typeof window.wrappedJSObject.__domarchiaProbePage !== "undefined";
    } catch (error) {}
    try {
      info.hasUnsafeWindow = typeof unsafeWindow !== "undefined";
    } catch (error) {}
    try {
      info.hasExportFunction = typeof exportFunction === "function";
    } catch (error) {}
    try {
      info.hasCloneInto = typeof cloneInto === "function";
    } catch (error) {}
    try {
      info.hasGMInfo = typeof GM_info !== "undefined";
    } catch (error) {}
    try {
      info.hasGM = typeof GM !== "undefined";
    } catch (error) {}

    if (info.wrappedDiffers || info.hasExportFunction || info.hasUnsafeWindow) {
      info.world = "content-sandbox";
    } else if (info.directPageMarker) {
      info.world = "page";
    } else if (info.wrappedPageMarker) {
      info.world = "content-sandbox";
    }
    return info;
  }

  function nonce() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID().replace(/-/g, "");
    }
    return (
      Date.now().toString(16) +
      Math.random().toString(16).slice(2) +
      Math.random().toString(16).slice(2)
    );
  }

  function setupTop() {
    var result = {
      role: "top",
      world: worldInfo(),
      nonce: nonce(),
      sourceReply: false,
      sourceOrigin: null,
      topSawFrame: false,
      frameWorld: null,
      portReply: false,
      portWorld: null,
      errors: [],
    };
    var frame = document.getElementById("probe-frame");
    if (!frame) {
      result.errors.push("probe-frame missing");
      report(result);
      return;
    }

    var saved = null;
    try {
      saved = frame.contentWindow;
    } catch (error) {
      result.errors.push("contentWindow: " + String(error));
    }

    var sent = false;
    function send() {
      if (sent || !saved) return;
      sent = true;
      var channel = new MessageChannel();
      channel.port1.onmessage = function (event) {
        var data = event.data;
        if (!data || data.ns !== "domarchia-probe" || data.type !== "probe:port-reply") return;
        if (data.nonce !== result.nonce) return;
        result.portReply = true;
        result.portWorld = data.world || null;
      };
      try {
        saved.postMessage(
          { ns: "domarchia-probe", v: 1, type: "probe", nonce: result.nonce, run: RUN },
          "*",
          [channel.port2]
        );
      } catch (error) {
        result.errors.push("postMessage: " + String(error));
      }
    }

    window.addEventListener("message", function (event) {
      var data = event.data;
      if (!data || data.ns !== "domarchia-probe" || data.nonce !== result.nonce) return;
      if (data.type !== "probe:reply") return;
      result.sourceReply = true;
      result.sourceOrigin = event.origin;
      result.frameWorld = data.world || null;
      try {
        result.topSawFrame = event.source === saved;
      } catch (error) {
        result.errors.push("source compare: " + String(error));
      }
    });

    if (frame.contentWindow) {
      setTimeout(send, 250);
      setTimeout(send, 800);
    } else {
      frame.addEventListener("load", send);
    }
    setTimeout(function () {
      report(result);
    }, 1800);
  }

  function setupFrame() {
    var world = worldInfo();
    window.addEventListener("message", function (event) {
      var data = event.data;
      if (!data || data.ns !== "domarchia-probe" || data.type !== "probe") return;

      var payload = {
        role: "frame",
        world: world,
        nonce: data.nonce,
        sameTop: false,
        sameTopError: null,
        eventOrigin: event.origin,
        sourceReplySent: false,
        sourceReplyError: null,
        portReplySent: false,
        portReplyError: null,
      };

      try {
        payload.sameTop = event.source === window.top;
      } catch (error) {
        payload.sameTopError = String(error);
      }

      try {
        event.source.postMessage(
          {
            ns: "domarchia-probe",
            v: 1,
            type: "probe:reply",
            nonce: data.nonce,
            run: data.run || RUN,
            world: world.world,
          },
          event.origin
        );
        payload.sourceReplySent = true;
      } catch (error) {
        payload.sourceReplyError = String(error);
      }

      var port = event.ports && event.ports[0];
      if (port) {
        try {
          port.postMessage({
            ns: "domarchia-probe",
            v: 1,
            type: "probe:port-reply",
            nonce: data.nonce,
            run: data.run || RUN,
            world: world.world,
          });
          payload.portReplySent = true;
        } catch (error) {
          payload.portReplyError = String(error);
        }
      }
      report(payload);
    });
  }

  try {
    if (window.top !== window.self) {
      setupFrame();
    } else {
      setupTop();
    }
  } catch (error) {
    report({ role: "bootstrap", error: String(error), world: worldInfo() });
  }
})();
