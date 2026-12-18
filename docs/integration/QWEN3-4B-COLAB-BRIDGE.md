# Qwen3-4B on Google Colab: temporary bridge

Status: the model has been manually verified by the project owner in a Colab T4 session. This document describes the next integration step; it does not claim that a public API or persistent service is already running.

## Important deployment boundary

A successful `transformers` generation in a notebook proves inference works in that runtime. It does not expose an HTTP endpoint to INFINYX. Colab runtimes are temporary and can disconnect, so this is a development smoke-test bridge only, not a production hosting plan.

Do not publish the notebook, model files, Hugging Face credentials, API bearer tokens, or tunnel credentials. Do not put secrets in GitHub or browser/mobile code.

## Bridge contract

The intended temporary bridge is an authenticated HTTPS endpoint implementing the OpenAI-compatible route:

- `POST /v1/chat/completions`
- JSON request: `{"model":"Qwen/Qwen3-4B","messages":[{"role":"user","content":"..."}]}`
- JSON response: `{"model":"Qwen/Qwen3-4B","choices":[{"index":0,"message":{"role":"assistant","content":"..."}}]}`

The bridge must:
1. Reuse the already loaded `tokenizer` and `model` objects in the notebook; do not download/load a second model copy.
2. Require a random bearer token and compare it safely.
3. Accept only the configured model ID and bounded text-only chat messages.
4. Set a finite request limit and generation limit; serialize generation so concurrent requests do not overload the T4.
5. Return generic errors without exposing stack traces, credentials, or internal paths.
6. Be reachable only through an HTTPS tunnel protected by the bearer token. Never expose an unauthenticated notebook port.

## Colab API cell (run only after the model has answered locally)

Install the small HTTP server dependencies in a new Colab cell:

```python
%pip -q install fastapi uvicorn
```

Then run the following in a separate cell. It assumes the existing notebook variables are named `model` and `tokenizer`:

```python
import os, secrets, threading, time, socket
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
import uvicorn
import torch

MODEL_ID = "Qwen/Qwen3-4B"
API_TOKEN = secrets.token_urlsafe(32)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
generation_lock = threading.Lock()

class Message(BaseModel):
    role: str = Field(pattern="^(system|user|assistant)$")
    content: str = Field(min_length=1, max_length=4000)

class ChatRequest(BaseModel):
    model: str = MODEL_ID
    messages: list[Message] = Field(min_length=1, max_length=20)
    max_tokens: int = Field(default=256, ge=1, le=512)

@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_ID}

@app.post("/v1/chat/completions")
def chat(body: ChatRequest, authorization: str | None = Header(default=None)):
    if not secrets.compare_digest(authorization or "", "Bearer " + API_TOKEN):
        raise HTTPException(status_code=401, detail="unauthorized")
    if body.model != MODEL_ID:
        raise HTTPException(status_code=400, detail="unsupported_model")
    messages = [m.model_dump() for m in body.messages]
    try:
        with generation_lock, torch.inference_mode():
            inputs = tokenizer.apply_chat_template(
                messages,
                tokenize=True,
                add_generation_prompt=True,
                return_tensors="pt",
                return_dict=True,
                enable_thinking=False,
            ).to(model.device)
            output = model.generate(
                **inputs,
                max_new_tokens=body.max_tokens,
                do_sample=True,
                temperature=0.7,
                top_p=0.8,
            )
            answer = tokenizer.decode(
                output[0][inputs["input_ids"].shape[-1]:],
                skip_special_tokens=True,
            ).strip()
        return {
            "id": "colab-qwen3-4b",
            "model": MODEL_ID,
            "choices": [{
                "index": 0,
                "message": {"role": "assistant", "content": answer},
                "finish_reason": "stop",
            }],
        }
    except Exception:
        raise HTTPException(status_code=502, detail="inference_failed")

# Run Uvicorn in a background thread so Colab can execute other cells.
server_thread = threading.Thread(
    target=lambda: uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning"),
    daemon=True,
)
server_thread.start()

# Wait briefly for the local port to become available.
for _ in range(20):
    try:
        with socket.create_connection(("127.0.0.1", 8000), timeout=0.5):
            break
    except OSError:
        time.sleep(0.5)
else:
    raise RuntimeError("Qwen API did not start on port 8000.")

print("Qwen API is listening on port 8000.")
print("Keep API_TOKEN private; use it only in the INFINYX server secret store.")
```

The bearer token remains in the notebook variable API_TOKEN; do not print it into chat or commit it. The server runs in a daemon background thread, so other Colab cells remain usable. The service ends when the Colab runtime stops. Configure QWEN_COLAB_BASE_URL and QWEN_COLAB_TOKEN only in the INFINYX server's secret environment.

## Remaining work before INFINYX can call the model

- Provide a secure, stable HTTPS route from the Colab runtime to the INFINYX server. The URL must be treated as configuration, not supplied by an end user.
- [x] Add a dedicated OpenAI-compatible Qwen Colab adapter to INFINYX (separate from the Neon-specific adapter).
- Store the endpoint URL and bearer token only in server-side deployment secrets. The integration branch uses QWEN_COLAB_BASE_URL, QWEN_COLAB_TOKEN, INFINYX_LLM_PROVIDER=qwen-colab, and INFINYX_LLM_MODEL=Qwen/Qwen3-4B.
- Verify a non-sensitive request end-to-end, then confirm behavior after a Colab disconnect/reconnect.
- Do not switch production traffic to a Colab session. Use a persistent inference host for production.

## Source

Official Qwen3-4B model card: https://huggingface.co/Qwen/Qwen3-4B
