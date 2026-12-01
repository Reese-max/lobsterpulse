"""Replay documented signal availability using only synthetic timestamps."""

import json


def record(name, received, **attributes):
    return {"name": name, "received_s": received, "session.id": "fixture", **attributes}


def replay():
    common = [
        record("claude_code.session.count", 0, value=1),
        record("claude_code.user_prompt", 1, **{"event.timestamp_s": 1}),
    ]
    cases = {}
    for outcome in ("accept", "reject", "no_prompt"):
        waits = outcome != "no_prompt"
        hooks = [record("SessionStart", 0), record("UserPromptSubmit", 1)]
        otel = common.copy()
        if waits:
            hooks.append(record("PermissionRequest", 2))
            otel.extend(
                [
                    record(
                        "claude_code.tool_decision",
                        5,
                        decision=outcome,
                        source="user_temporary" if outcome == "accept" else "user_reject",
                        tool_use_id="fixture-tool",
                        **{"event.timestamp_s": 5},
                    ),
                    record(
                        "claude_code.tool.blocked_on_user",
                        5,
                        decision=outcome,
                        start_s=2,
                        end_s=5,
                        duration_ms=3000,
                    ),
                ]
            )
        hooks.extend([record("Stop", 6), record("SessionEnd", 7)])
        cases[outcome] = {"hooks": hooks, "otel": otel}

    probes = []
    for t in (2, 3, 4, 5):
        prefixes = {
            case: [entry for entry in streams["otel"] if entry["received_s"] <= t]
            for case, streams in cases.items()
        }
        identical = prefixes["accept"] == prefixes["reject"] == prefixes["no_prompt"]
        assert identical == (t < 5)
        assert all(
            entry["received_s"] >= entry.get("end_s", 0)
            for entry in prefixes["accept"] + prefixes["reject"]
        )
        if t < 5:
            assert all(
                any(
                    e["name"] == "PermissionRequest" and e["received_s"] <= t
                    for e in streams["hooks"]
                )
                == (case != "no_prompt")
                for case, streams in cases.items()
            )
        probes.append(
            {
                "probe_s": t,
                "otel_prefixes_identical": identical,
                "otel_wait_evidence": "UNKNOWN" if identical else "HISTORICAL",
            }
        )
    return {"fixture": "synthetic-contract-replay-v1", "streams": cases, "probes": probes}


if __name__ == "__main__":
    print(json.dumps(replay(), indent=2))
