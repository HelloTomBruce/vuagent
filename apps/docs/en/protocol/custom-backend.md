# Integrating a Custom Backend (Python / Go / Java)

> Vuagent's web frontend is fully decoupled from the underlying Harness server. As long as your backend conforms to the `@vuagent/protocol` specification, you can drive the Vuagent UI with **Python (FastAPI / LangGraph / CrewAI), Go, Java**, or any other stack!

---

## Minimal Implementation Contract

To drive the `@vuagent/ui` frontend (e.g. `VaAgentChat` or `useAgentChat`), your backend only needs to implement two standard endpoints:

1. **`POST /api/chat`**: receives user input from the frontend and returns a spec-compliant `text/event-stream` SSE stream;
2. **`POST /api/action/:actionId`** (optional — only when using HITL approvals or interactive cards): receives decisions made by the user on the frontend.

---

## Minimal Python (FastAPI) Integration Example

Below is a complete, runnable Python FastAPI backend example. It demonstrates how to simulate streaming text and deliver a tool-call card:

```python
# main.py
import asyncio
import json
import time
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

app = FastAPI()

# Allow CORS (for local frontend development)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def sse_pack(event_data: dict) -> str:
    """Pack a single event in standard SSE format"""
    return f"data: {json.dumps(event_data, ensure_ascii=False)}\n\n"

async def mock_agent_event_stream(prompt: str):
    seq = 1

    # 1. Send the turn start event (turn_start)
    yield sse_pack({
        "type": "turn_start",
        "turnId": f"turn_{int(time.time())}",
        "startedAt": int(time.time() * 1000),
        "seq": seq
    })
    seq += 1
    await asyncio.sleep(0.3)

    # 2. Stream the text reply (text_delta)
    reply_text = f"Received your instruction: '{prompt}'. Analyzing the business logic..."
    for char in reply_text:
        yield sse_pack({
            "type": "text_delta",
            "messageId": "msg_001",
            "delta": char,
            "seq": seq
        })
        seq += 1
        await asyncio.sleep(0.04)

    # 3. Simulate triggering a UI plan card (ui_agent_plan)
    yield sse_pack({
        "type": "ui_agent_plan",
        "title": "Business execution plan",
        "steps": [
            {"id": "step_1", "title": "Validate user permissions and risk control", "status": "completed"},
            {"id": "step_2", "title": "Call the core database to update the order", "status": "in_progress"},
            {"id": "step_3", "title": "Send Feishu/email approval notification", "status": "pending"}
        ],
        "seq": seq
    })
    seq += 1
    await asyncio.sleep(0.5)

    # 4. Send the turn end event (turn_end)
    yield sse_pack({
        "type": "turn_end",
        "stepCount": 2,
        "durationMs": 1500,
        "seq": seq
    })

@app.post("/api/chat")
async def chat_endpoint(request: Request):
    body = await request.json()
    prompt = body.get("prompt", "")
    
    return StreamingResponse(
        mock_agent_event_stream(prompt),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "x-vuagent-protocol-version": "1"
        }
    )

@app.post("/api/action/{action_id}")
async def handle_action(action_id: str, request: Request):
    payload = await request.json()
    print(f"Received frontend user decision actionId={action_id}, payload={payload}")
    # Wake up the coroutine waiting on your backend here, or update database state
    return {"success": True}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
```

### Verify It
1. Install the dependencies and start:
   ```bash
   pip install fastapi uvicorn
   python main.py
   ```
2. Point the `apiBaseUrl` of `useAgentChat` or `VaAgentChat` at `http://localhost:8000` — the frontend component renders the plan card and the text stream perfectly!

---

## Recommended Pattern for LangGraph / LangChain

If your backend builds a complex multi-agent state graph on LangGraph:

```text
LangGraph StateGraph ──▶ capture Graph Node outputs ──▶ map to Vuagent's 18 events ──▶ deliver over SSE
```

1. **Node start/end**: capture `on_chat_model_stream` in LangGraph's `astream_events` and map it directly to `text_delta`;
2. **Tool calls**: capture `on_tool_start` and map it to `tool_call_start`; map the tool's return value to `tool_call_result`;
3. **Interrupt-based suspension**: when LangGraph hits `interrupt()` for a human breakpoint, push a `suspended` event (carrying the `actionId`) to the frontend. After the frontend user clicks, it calls `/api/action/:id`, and the backend calls `graph.update_state()` or `graph.resume()` to resume graph execution.

---

## Key Points for Go / Java / Other Languages

No matter which backend language you use, keep these 3 core principles in mind:

1. **Response header standard**: must include `Content-Type: text/event-stream` and disable buffering (`X-Accel-Buffering: no` for Nginx reverse proxies);
2. **Event JSON format**: every event object must contain a `type` field (one of the 18 protocol events);
3. **Flush in batches**: after generating each event, explicitly flush the output stream buffer so the frontend receives incremental frames immediately.

---

## Protocol Testing & Self-Check Tools

To help third-party backend developers verify that their SSE output is fully compliant, `@vuagent/protocol` ships an out-of-the-box runtime validator:

```ts
import { validateHarnessStreamEvent } from "@vuagent/protocol";

const [isValid, errors] = validateHarnessStreamEvent(myEventPayload);
if (!isValid) {
  console.error("Event violates the protocol contract:", errors);
}
```

Continue with:
👉 [HITL Actions & Approval Callback Protocol](/en/protocol/actions)
