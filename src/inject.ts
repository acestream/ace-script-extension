import LoggerCore from "./app/logger/core";
import MessageWriter from "./app/logger/message_writer";
import { CustomEventMessage } from "@Packages/message/custom_event_message";
import { Server } from "@Packages/message/server";
import { InjectRuntime } from "./app/service/content/inject";
import type { ScriptLoadInfo } from "./app/service/service_worker/types";
import type { GMInfoEnv } from "./app/service/content/types";

const msg = new CustomEventMessage(MessageFlag, false);

// 加载logger组件
const logger = new LoggerCore({
  writer: new MessageWriter(msg),
  labels: { env: "inject", href: window.location.href },
});

const server = new Server("inject", msg);

server.on("pageLoad", (data: { scripts: ScriptLoadInfo[]; envInfo: GMInfoEnv }) => {
  logger.logger().debug("inject start");
  // 监听事件
  const runtime = new InjectRuntime(server, msg, data.envInfo);
  runtime.init();
  runtime.start(data.scripts);

  watchDOM((node: HTMLElement) => {
    exposeVersion(data.envInfo.extensionVersion, node)
  })
});

///////////////////////////////////////////////////////////////////////////////////
// Ace Script stuff

//TODO: implement
const IS_FIREFOX = false;

function getVendor() {
  //TODO: implement
  return '??'
}

function isDomainAllowed(host: string) {
  try {
    const allowedDomains = [
      'acestream.org',
      'acestream.net',
      'acestream.me',
      'acestream.media',
      'silvercube12.xyz', // acestream technical domain
      'localhost',
      '127.0.0.1',
    ];
    const targetHost = host.split('.').slice(-2).join('.');

    return allowedDomains.includes(targetHost);
  } catch (e) {
    console.log(`isDomainAllowed: error: ${e}`);
  }
}

function watchDOM(func: Function) {
  const observer = new MutationObserver(mutations => {
    mutations.forEach(mutation => {
      [].forEach.call(mutation.addedNodes, node => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          func(node);
        }
        [].forEach.call(node.childNodes, child => {
          if (child.nodeType === Node.ELEMENT_NODE) {
            func(child);
          }
        });
      });
    });
  });

  func();
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

function exposeVersion(version: string | undefined, node: HTMLElement | null) {
  const BRIDGE_ID = 'x-acestream-awe-version';
  let el = node;
  if (!el) {
    el = document.getElementById(BRIDGE_ID);
    if (!el) {
      return false;
    }
  } else if (el.id !== BRIDGE_ID) {
    return false;
  }

  function sendResponse(target, requestId) {
    try {
      const vendor = getVendor();
      target.setAttribute('data-vendor', vendor);
      target.setAttribute('data-version', version);

      const payload = { response: { vendor, version } };
      if (requestId) {
        payload.requestId = requestId;
      }

      let payloadToSend;
      if(IS_FIREFOX) {
        // In FF we cannot pass objects directly from content script to page script. Such objects
        // must be expicitly cloned with special "cloneInto" function.
        payloadToSend = cloneInto(payload, window);
      } else {
        payloadToSend = payload;
      }

      const event = new CustomEvent('response', { detail: payloadToSend });
      target.dispatchEvent(event);
    } catch (e) {
      if (process.env.DEV) console.error(e);
    }
  }

  if (isDomainAllowed(window.location.hostname)) {
    sendResponse(el);
    el.addEventListener('request', e => {
      sendResponse(el, e.detail.requestId);
    }, false);
  }

  return true;
}