import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { buildScenarioFacts, renderCompareFacts, type CompareScenarioInput, type CompareInsights } from "@/lib/compareFacts";

// Several simulations + Monte Carlo + an LLM call: give it the full budget.
export const runtime = "nodejs";
export const maxDuration = 60;

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");
const MODEL_CANDIDATES = ["gemini-4-hydrogen", "gemini-2.5-flash", "gemini-flash-latest", "gemini-2.0-flash"];


// POST { scenarios: [{ name, config, windDown? }], snapshot, liveGoogPrice? }
export async function POST(req: Request) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json({ error: "Gemini API key not configured", detail: "GEMINI_API_KEY is missing on the server." }, { status: 503 });
    }
    const body = await req.json();
    const scenarios: CompareScenarioInput[] = Array.isArray(body?.scenarios) ? body.scenarios.slice(0, 4) : [];
    if (scenarios.length < 2 || !body?.snapshot) {
      return NextResponse.json({ error: "Pick at least two scenarios to compare." }, { status: 400 });
    }

    const facts = buildScenarioFacts({ scenarios, snapshot: body.snapshot, liveGoogPrice: typeof body.liveGoogPrice === "number" ? body.liveGoogPrice : 0 });
    const factSheet = renderCompareFacts(facts, scenarios.map((s) => s.config));
    const year = new Date().getFullYear();

    const prompt = `
You are a thoughtful, plain-spoken retirement planner helping someone choose between versions of their own plan. The current year is ${year}.

Each scenario has two halves:
1. MONEY, from a deterministic projection plus Monte Carlo odds.
2. A WIND-DOWN plan: how their remaining weeks at work will feel, graded protected (leave, breaks, holidays), engaged flow (good hard work), coast (low effort), or friction (draining work). Leave in the wind-down is a planning layer: it does NOT change income in the money projection. Only the exit date links the two halves.

The person is weighing time and energy against money: how many more weeks of work, and how draining they are, versus how much more security they buy. Help them see the real trade-off.

Rules:
- Use the actual numbers below; cite them. Don't invent numbers.
- Name each scenario exactly as given.
- Compare, don't just describe: say what each scenario buys and what it costs relative to the others.
- Use the "What differs" list to explain WHY the results differ.
- If an extra stretch of work buys little security (e.g. Monte Carlo odds barely move, or the scenarios are all already very safe or all unsafe), say so plainly.
- Be warm and direct. No generic advice, no disclaimers, and don't name any employer or company.

${factSheet}

Return ONLY raw JSON in exactly this shape:
{
  "headline": "one sentence, under 20 words, naming the key trade-off",
  "verdict": "2-4 sentences: how the scenarios really differ and what the choice comes down to, citing numbers",
  "scenarios": [{ "name": "exact scenario name", "take": "1-2 sentences on what it buys and costs vs the others", "bestIf": "short phrase: who or when this is the right pick" }],
  "tradeoffs": ["2-4 specific trade-offs between the scenarios, each with numbers"],
  "watchouts": ["1-3 risks or blind spots in these numbers worth checking"],
  "questions": ["2-3 questions they should ask themselves to decide"]
}
`;

    let text = "";
    let lastErr: unknown = null;
    for (const modelName of MODEL_CANDIDATES) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName, generationConfig: { responseMimeType: "application/json" } });
        const result = await model.generateContent(prompt);
        text = result.response.text();
        if (text) break;
      } catch (e) {
        lastErr = e;
        console.warn(`Gemini model ${modelName} failed: ${(e as Error)?.message}`);
      }
    }
    if (!text) {
      const msg = (lastErr as Error)?.message || "All Gemini models failed";
      const isAuth = /API key|PERMISSION_DENIED|leaked|API_KEY_INVALID/i.test(msg);
      return NextResponse.json({ error: isAuth ? "Gemini API key invalid or revoked" : "Analysis failed", detail: msg }, { status: isAuth ? 401 : 502 });
    }

    let insights: CompareInsights;
    try {
      const raw = JSON.parse(text.replace(/```json|```/g, "").trim());
      const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
      insights = {
        headline: String(raw.headline ?? ""),
        verdict: String(raw.verdict ?? ""),
        scenarios: Array.isArray(raw.scenarios)
          ? raw.scenarios.map((s: Record<string, unknown>) => ({ name: String(s?.name ?? ""), take: String(s?.take ?? ""), bestIf: String(s?.bestIf ?? "") }))
          : [],
        tradeoffs: arr(raw.tradeoffs), watchouts: arr(raw.watchouts), questions: arr(raw.questions),
      };
    } catch {
      return NextResponse.json({ error: "Analysis returned an unexpected format", detail: text.slice(0, 400) }, { status: 502 });
    }
    return NextResponse.json({ insights });
  } catch (err) {
    console.error("Compare analysis error:", (err as Error).message);
    return NextResponse.json({ error: "Analysis failed", detail: (err as Error).message }, { status: 500 });
  }
}
