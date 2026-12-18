#!/usr/bin/env bash
set -Eeuo pipefail

MODEL="${RINOVYX_RINA_MODEL:-qwen3:4b}"
HOST="127.0.0.1"
PORT="11434"
BASE_URL="http://${HOST}:${PORT}"
WORK_DIR="${RINOVYX_SMOKE_DIR:-/tmp/rinovyx-rina-gpu-smoke}"
mkdir -p "$WORK_DIR"
chmod 700 "$WORK_DIR"

if [[ ! "$MODEL" =~ ^[A-Za-z0-9._:/-]{1,120}$ ]]; then
  echo "Invalid model tag." >&2
  exit 2
fi

for command_name in ollama curl python3 ss; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "Missing required command: $command_name" >&2
    exit 2
  }
done

command -v nvidia-smi >/dev/null 2>&1 || {
  echo "NVIDIA GPU runtime is not visible (nvidia-smi missing)." >&2
  exit 3
}
nvidia-smi

if ! curl --silent --fail --max-time 2 "$BASE_URL/api/version" >/dev/null; then
  echo "Starting Ollama on loopback only..."
  OLLAMA_HOST="$HOST:$PORT" nohup ollama serve >"$WORK_DIR/ollama.log" 2>&1 &
  OLLAMA_PID=$!
  echo "$OLLAMA_PID" >"$WORK_DIR/ollama.pid"
  for _ in $(seq 1 30); do
    if curl --silent --fail --max-time 2 "$BASE_URL/api/version" >/dev/null; then
      break
    fi
    sleep 2
  done
fi

curl --silent --fail --max-time 5 "$BASE_URL/api/version" >"$WORK_DIR/ollama-version.json" || {
  echo "Ollama did not become ready. See $WORK_DIR/ollama.log" >&2
  exit 4
}

mapfile -t OLLAMA_LISTENERS < <(ss -lnt | awk -v port=":$PORT" '$4 ~ port"$" { print $4 }')
if [[ ${#OLLAMA_LISTENERS[@]} -eq 0 ]]; then
  echo "Ollama listener was not found. Refusing to send model requests." >&2
  exit 5
fi
for listener in "${OLLAMA_LISTENERS[@]}"; do
  if [[ "$listener" != "127.0.0.1:$PORT" && "$listener" != "[::1]:$PORT" ]]; then
    echo "Ollama is exposed beyond loopback ($listener). Refusing to send model requests." >&2
    exit 5
  fi
done

echo "Pulling model: $MODEL"
ollama pull "$MODEL"

python3 - "$BASE_URL" "$MODEL" "$WORK_DIR" <<'PY'
import json
import pathlib
import sys
import urllib.request

base_url, model, work_dir = sys.argv[1:]
work = pathlib.Path(work_dir)

def post(path, payload):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        base_url + path,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=150) as response:
        raw = response.read(96 * 1024 + 1)
    if len(raw) > 96 * 1024:
        raise RuntimeError("Provider response exceeded 96 KiB.")
    parsed = json.loads(raw.decode("utf-8"))
    (work / (path.rsplit("/", 1)[-1] + ".json")).write_text(
        json.dumps(parsed, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return parsed

persian = post("/v1/chat/completions", {
    "model": model,
    "stream": False,
    "temperature": 0.1,
    "max_tokens": 128,
    "messages": [
        {"role": "system", "content": "به فارسی روان و کوتاه پاسخ بده."},
        {"role": "user", "content": "در یک جمله بگو برای بازاریابی یک محصول چه اطلاعاتی لازم داری؟"}
    ],
})
message = persian["choices"][0]["message"]
if not isinstance(message.get("content"), str) or len(message["content"].strip()) < 8:
    raise RuntimeError("Persian chat smoke test failed.")
print("PERSIAN_CHAT=PASS")
print("PERSIAN_REPLY=" + message["content"].replace("\\n", " ")[:300])

tool_result = post("/v1/chat/completions", {
    "model": model,
    "stream": False,
    "temperature": 0,
    "max_tokens": 128,
    "messages": [
        {"role": "system", "content": "اگر ابزار مناسب موجود است، برای پیدا کردن محصولات کیف فروشگاه از آن استفاده کن."},
        {"role": "user", "content": "محصولات کیف را در کاتالوگ جست‌وجو کن."}
    ],
    "tools": [{
        "type": "function",
        "function": {
            "name": "catalog_search",
            "description": "Search the authenticated seller catalog.",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {"query": {"type": "string", "maxLength": 80}},
                "required": ["query"]
            }
        }
    }]
})
assistant_message = tool_result["choices"][0]["message"]
tool_calls = assistant_message.get("tool_calls") or []
selected = next((
    call for call in tool_calls
    if call.get("type") == "function"
    and call.get("function", {}).get("name") == "catalog_search"
), None)
if not selected:
    raise RuntimeError("Model did not produce the required catalog_search function call.")
arguments = json.loads(selected["function"].get("arguments", "{}"))
if not isinstance(arguments, dict) or not isinstance(arguments.get("query"), str) or not arguments["query"].strip():
    raise RuntimeError("Model emitted invalid catalog_search arguments.")
print("FUNCTION_CALL=PASS")

round_trip = post("/v1/chat/completions", {
    "model": model,
    "stream": False,
    "temperature": 0,
    "max_tokens": 160,
    "messages": [
        {"role": "system", "content": "نتیجه ابزار را دقیق و کوتاه به فارسی توضیح بده. ادعای انتشار یا خرید قطعی نکن."},
        {"role": "user", "content": "محصولات کیف را در کاتالوگ جست‌وجو کن."},
        assistant_message,
        {
            "role": "tool",
            "tool_call_id": selected["id"],
            "name": "catalog_search",
            "content": json.dumps({
                "ok": True,
                "result": {
                    "products": [{
                        "name": "کیف آزمایشی",
                        "availabilityStatus": "active",
                        "stockQuantity": 3
                    }]
                }
            }, ensure_ascii=False)
        }
    ]
})
final_content = round_trip["choices"][0]["message"].get("content")
if not isinstance(final_content, str) or len(final_content.strip()) < 8:
    raise RuntimeError("Model failed to interpret a tool result and produce a final answer.")
print("TOOL_ROUND_TRIP=PASS")
print("MODEL=" + model)
print("SMOKE_TEST=PASS")
PY

echo "Logs and response evidence: $WORK_DIR"
echo "Keep this instance private. Stop the GPU instance after copying required evidence."
