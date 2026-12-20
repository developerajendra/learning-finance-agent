import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { handleMessage } from "@/server/ai/orchestrator";
import { ProviderConfigurationError } from "@/server/ai/contracts";

const MAX_MESSAGE_LENGTH = 4000;

/**
 * POST handler for web chat (served at /api/chat and the legacy
 * /api/modules/chatbot/message URL). Thin: auth, parse, delegate.
 */
export async function webChatPOST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.userId;

    const body = await request.json();
    const { message, conversationId } = body ?? {};

    if (typeof message !== "string" || !message.trim()) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 });
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)` }, { status: 400 });
    }

    // Context is always loaded server-side for the session user; any
    // client-supplied `context` is ignored.
    const result = await handleMessage({
      userId,
      channel: "web",
      message,
      conversationId: typeof conversationId === "string" ? conversationId : null,
    });

    return NextResponse.json({
      response: result.reply,
      followUps: result.followUps,
      conversationId: result.conversationId,
      actions: result.actions,
    });
  } catch (error) {
    const status = (error as { status?: number })?.status;
    const configuration = error instanceof ProviderConfigurationError || status === 401 || status === 403 ||
      status === 404 || (status === 400 && error instanceof Error && /api.key/i.test(error.message));
    // SDK errors can contain request data and secrets.
    console.error("[Chatbot] Request failed", { status, configuration });
    if (configuration) return NextResponse.json({ error: "Check the assistant provider configuration." }, { status: 503 });
    if (status === 429) return NextResponse.json({ error: "Assistant rate limit reached." }, { status: 429 });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 502 });
  }
}
