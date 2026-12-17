/**
 * Scripted practice partner for the sandbox and pre-launch review mode. It is
 * always introduced as scripted so nobody mistakes it for a person, and it
 * doubles as a live demonstration of the content-masking engine.
 */

import "server-only";
import { getContainer } from "./container";
import { getBus } from "./bus";
import { newMessageId } from "./ids";
import { sanitizeMessage } from "../sanitize";

export const DEMO_SESSION_ID = "sc-demo-partner";

interface ScriptState {
  roomId: string;
  userSessionId: string;
  userMessages: number;
  nudged: boolean;
  finished: boolean;
}

const SCRIPTS = globalThis as unknown as { __scScripts?: Map<string, ScriptState> };

function scriptStates(): Map<string, ScriptState> {
  if (!SCRIPTS.__scScripts) SCRIPTS.__scScripts = new Map();
  return SCRIPTS.__scScripts;
}

function later(ms: number, run: () => void): void {
  const timer = setTimeout(run, ms);
  if (typeof timer === "object" && "unref" in timer) {
    (timer as { unref: () => void }).unref();
  }
}

async function roomAlive(roomId: string): Promise<boolean> {
  const { ephemeral } = getContainer();
  const room = await ephemeral.getRoom(roomId);
  return room !== null && room.state !== "closed";
}

async function sendDemoMessage(roomId: string, text: string): Promise<void> {
  if (!(await roomAlive(roomId))) return;
  const { realtime } = getContainer();
  const message = {
    id: newMessageId(),
    authorId: DEMO_SESSION_ID,
    text: sanitizeMessage(text),
    sentAt: Date.now(),
  };
  await realtime.appendMessage(roomId, message);
  getBus().publish(roomId, { type: "message", message });
}

async function demoTypingThenSay(roomId: string, text: string, typingMs = 1_400): Promise<void> {
  if (!(await roomAlive(roomId))) return;
  getBus().publish(roomId, { type: "typing", fromPartner: true, until: Date.now() + typingMs + 600 });
  later(typingMs, () => {
    void sendDemoMessage(roomId, text);
  });
}

/** Wires the scripted partner into a freshly created practice room. */
export function attachScript(roomId: string, userSessionId: string): void {
  scriptStates().set(roomId, { roomId, userSessionId, userMessages: 0, nudged: false, finished: false });
  later(900, () => {
    void demoTypingThenSay(
      roomId,
      "Hi. I am a scripted partner for practicing with this room before you match with a person.",
      1_300,
    );
  });
  later(5_400, () => {
    void demoTypingThenSay(
      roomId,
      "Send a message, drag one of my messages upward to reply to it, or press Report to see how reporting works.",
      1_500,
    );
  });
  later(26_000, () => {
    const state = scriptStates().get(roomId);
    if (!state || state.userMessages > 0 || state.nudged) return;
    state.nudged = true;
    void demoTypingThenSay(roomId, "Whenever you are ready, send a message to see the room controls.", 1_100);
  });
}

/** Called by the room service whenever the human participant sends a message. */
export function notifyUserMessage(roomId: string, message: { authorId: string }): void {
  const state = scriptStates().get(roomId);
  if (!state || message.authorId === DEMO_SESSION_ID) return;
  state.userMessages += 1;
  if (state.finished) return;

  if (state.userMessages === 1) {
    void demoTypingThenSay(
      roomId,
      "Received. As a scripted partner my lines are fixed, so this stays a practice conversation.",
      1_600,
    );
  } else if (state.userMessages === 2) {
    // Deliberate contact material: the masking engine should hide both of
    // these before they reach the other side, which the user can watch happen.
    void demoTypingThenSay(
      roomId,
      "Safety check: I am typing a phone number and a link on purpose so you can watch masking hide them. Call 01711 234 567 or open www.example.com",
      2_000,
    );
  } else {
    state.finished = true;
    void demoTypingThenSay(
      roomId,
      "That is everything I can say. Swipe the header or press Next to move on and match with a person.",
      1_400,
    );
  }
}
