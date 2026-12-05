import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { invokeFunction } from "@/lib/invoke-function";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Mountain, ArrowLeft, BookOpen } from "lucide-react";
import { toast } from "sonner";
import { FlowIcon } from "@/lib/flow-icon";

export const Route = createFileRoute("/_authenticated/flow/$slug")({
  head: () => ({ meta: [{ title: "Reflect — The Ascent" }] }),
  component: FlowRunner,
});

type Question = {
  id: string;
  type: "text" | "textarea" | "select";
  prompt: string;
  placeholder?: string;
  required?: boolean;
  options?: string[];
  interpolation_key?: string;
  show_if?: { question_id: string; not_empty?: boolean };
};

type Template = {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  questions_json: Question[];
};

function interpolate(prompt: string, responses: Record<string, string>) {
  return prompt.replace(/\{(\w+)\}/g, (_, key) => responses[key] ?? "");
}

/**
 * Templates authored outside the app use varying field names.
 * Normalize any reasonable shape into the Question shape the runner expects.
 */
function normalizeQuestions(raw: unknown): Question[] {
  let list: unknown = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (list && !Array.isArray(list) && typeof list === "object") {
    const obj = list as Record<string, unknown>;
    list = obj.questions ?? obj.items ?? obj.steps ?? obj.prompts ?? [];
  }
  if (!Array.isArray(list)) return [];

  return list
    .map((entry, i): Question | null => {
      if (typeof entry === "string") {
        return { id: `q${i + 1}`, type: "textarea", prompt: entry };
      }
      if (!entry || typeof entry !== "object") return null;
      const o = entry as Record<string, unknown>;

      const str = (...keys: string[]) => {
        for (const k of keys) {
          const v = o[k];
          if (typeof v === "string" && v.trim()) return v;
        }
        return undefined;
      };

      const prompt = str("prompt", "question", "text", "label", "title", "body");
      if (!prompt) return null;

      const id = str("id", "key", "slug", "name", "field") ?? `q${i + 1}`;

      const placeholder = str("placeholder", "hint", "helper_text");

      const rawOptions = o.options ?? o.choices ?? o.values;
      const options = Array.isArray(rawOptions)
        ? rawOptions
            .map((op) =>
              typeof op === "string"
                ? op
                : op && typeof op === "object"
                  ? ((op as Record<string, unknown>).label as string) ??
                    ((op as Record<string, unknown>).value as string)
                  : undefined,
            )
            .filter((op): op is string => typeof op === "string" && op.length > 0)
        : undefined;

      const rawType = (str("type", "input_type", "inputType", "kind", "field_type") ?? "")
        .toLowerCase()
        .trim();
      let type: Question["type"] = "textarea";
      if (options && options.length > 0) type = "select";
      else if (["text", "string", "short", "short_text", "input", "single_line"].includes(rawType))
        type = "text";
      else if (["select", "choice", "options", "radio", "dropdown", "multiple_choice"].includes(rawType))
        type = "select";

      const required =
        typeof o.required === "boolean"
          ? o.required
          : typeof o.is_required === "boolean"
            ? (o.is_required as boolean)
            : undefined;

      const showIfRaw = (o.show_if ?? o.showIf) as
        | { question_id?: string; questionId?: string; not_empty?: boolean }
        | undefined;
      const show_if =
        showIfRaw && (showIfRaw.question_id || showIfRaw.questionId)
          ? {
              question_id: (showIfRaw.question_id ?? showIfRaw.questionId)!,
              not_empty: showIfRaw.not_empty,
            }
          : undefined;

      return {
        id,
        type,
        prompt,
        ...(placeholder ? { placeholder } : {}),
        ...(required !== undefined ? { required } : {}),
        ...(options ? { options } : {}),
        ...(show_if ? { show_if } : {}),
      };
    })
    .filter((q): q is Question => q !== null);
}

function FlowRunner() {
  const { slug } = Route.useParams();
  const navigate = useNavigate();

  const [template, setTemplate] = useState<Template | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [phase, setPhase] = useState<"questions" | "verse">("questions");
  const [verse, setVerse] = useState<{
    reference: string;
    text: string;
    translation: string;
  } | null>(null);
  const [verseLoading, setVerseLoading] = useState(false);
  const [verseError, setVerseError] = useState<string | null>(null);

  const showsVerseStep = slug === "prayer" || slug === "bible";

  useEffect(() => {
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return;

      const { data: tpl, error: tplErr } = await supabase
        .from("flow_templates")
        .select("id,name,slug,icon,questions_json")
        .eq("slug", slug)
        .eq("is_active", true)
        .maybeSingle();
      if (tplErr || !tpl) {
        toast.error("Flow not found");
        navigate({ to: "/home" });
        return;
      }
      const t = {
        ...(tpl as unknown as Template),
        questions_json: normalizeQuestions((tpl as { questions_json: unknown }).questions_json),
      } as Template;
      if (t.questions_json.length === 0) {
        toast.error("This flow has no questions yet");
        navigate({ to: "/home" });
        return;
      }
      setTemplate(t);

      const { data: existing } = await supabase
        .from("flow_sessions")
        .select("id,responses_json")
        .eq("user_id", userData.user.id)
        .eq("flow_template_id", t.id)
        .eq("status", "in_progress")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existing) {
        setSessionId(existing.id);
        const r = (existing.responses_json ?? {}) as Record<string, string>;
        setResponses(r);
        // jump to first unanswered
        const firstUnanswered = t.questions_json.findIndex((q) => !r[q.id]);
        setIndex(firstUnanswered === -1 ? t.questions_json.length - 1 : firstUnanswered);
      } else {
        const { data: created, error: cErr } = await supabase
          .from("flow_sessions")
          .insert({
            user_id: userData.user.id,
            flow_template_id: t.id,
            responses_json: {},
            status: "in_progress",
          })
          .select("id")
          .single();
        if (cErr || !created) {
          toast.error("Could not start session");
          return;
        }
        setSessionId(created.id);
      }
      setLoading(false);
    })();
  }, [slug, navigate]);

  const visibleQuestions = useMemo(() => {
    if (!template) return [];
    return template.questions_json.filter((q) => {
      if (!q.show_if) return true;
      const target = responses[q.show_if.question_id];
      if (q.show_if.not_empty) return target && target.trim().length > 0;
      return true;
    });
  }, [template, responses]);

  if (loading || !template) {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Loading…
      </div>
    );
  }

  const safeIndex = Math.min(index, visibleQuestions.length - 1);
  const q = visibleQuestions[safeIndex];
  const value = responses[q.id] ?? "";
  const isLast = safeIndex === visibleQuestions.length - 1;
  const canContinue = !q.required || (value && value.trim().length > 0);

  async function saveAnswer(nextResponses: Record<string, string>) {
    if (!sessionId || !template) return;
    setSaving(true);
    const firstQ = template.questions_json[0];
    const title =
      firstQ && nextResponses[firstQ.id] ? nextResponses[firstQ.id].slice(0, 80) : undefined;
    await supabase
      .from("flow_sessions")
      .update({ responses_json: nextResponses, ...(title ? { title } : {}) })
      .eq("id", sessionId);
    setSaving(false);
  }

  async function runAnalyze() {
    if (!sessionId) return;
    setFinishing(true);
    try {
      await invokeFunction("analyze-flow", { sessionId });
      navigate({ to: "/session/$id", params: { id: sessionId } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reflection failed");
      setFinishing(false);
    }
  }

  async function loadVerse() {
    if (!sessionId) return;
    setVerseLoading(true);
    setVerseError(null);
    try {
      const data = await invokeFunction<{
        reference: string;
        text: string;
        translation: string;
      }>("fetch-verse", { sessionId });
      if (!data || typeof data !== "object" || !("text" in data)) {
        throw new Error("No verse returned");
      }
      setVerse(data);
    } catch (err) {
      setVerseError(err instanceof Error ? err.message : "Could not load verse");
    } finally {
      setVerseLoading(false);
    }
  }

  async function handleContinue() {
    const next = { ...responses, [q.id]: value };
    setResponses(next);
    await saveAnswer(next);
    if (isLast) {
      if (showsVerseStep) {
        setPhase("verse");
        void loadVerse();
      } else {
        await runAnalyze();
      }
    } else {
      setIndex(safeIndex + 1);
    }
  }

  function handleChange(v: string) {
    setResponses({ ...responses, [q.id]: v });
  }

  if (finishing) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 text-center">
        <Mountain className="h-10 w-10 text-primary animate-pulse" />
        <p className="mt-6 font-display text-2xl">Reflecting…</p>
        <p className="mt-2 text-sm text-muted-foreground max-w-sm">
          Reading what you wrote and preparing a response.
        </p>
      </div>
    );
  }

  if (phase === "verse") {
    return (
      <div className="min-h-screen text-foreground flex flex-col">
        <header className="px-6 py-5 flex items-center justify-between max-w-2xl mx-auto w-full">
          <button
            onClick={() => setPhase("questions")}
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
          <span className="text-xs text-muted-foreground">
            <FlowIcon name={template.icon} className="mr-1 inline h-4 w-4 align-[-2px]" />{template.name} · A verse for you
          </span>
        </header>

        <main className="flex-1 flex items-center px-6 py-12 max-w-2xl mx-auto w-full">
          <div className="w-full">
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <BookOpen className="h-4 w-4" />
              <span>A verse chosen for what you wrote</span>
            </div>

            {verseLoading && (
              <p className="mt-8 font-display text-2xl animate-pulse">
                Finding a verse for you…
              </p>
            )}

            {verseError && !verseLoading && (
              <div className="mt-8">
                <p className="font-display text-xl">We couldn't load a verse right now.</p>
                <p className="mt-2 text-sm text-muted-foreground">{verseError}</p>
                <Button className="mt-6" onClick={() => void loadVerse()}>
                  Try again
                </Button>
              </div>
            )}

            {verse && !verseLoading && (
              <>
                <blockquote className="mt-8 font-display text-2xl md:text-3xl leading-snug whitespace-pre-line">
                  {verse.text}
                </blockquote>
                <p className="mt-6 text-sm text-muted-foreground">
                  {verse.reference} · {verse.translation}
                </p>
              </>
            )}

            <div className="mt-10 flex items-center justify-between">
              <Button variant="ghost" onClick={() => setPhase("questions")}>
                Back
              </Button>
              <Button
                onClick={() => void runAnalyze()}
                disabled={verseLoading || !verse}
              >
                Finish & reflect
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }



  const prompt = interpolate(q.prompt, responses);
  const progress = ((safeIndex + 1) / visibleQuestions.length) * 100;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="px-6 py-5 flex items-center justify-between max-w-2xl mx-auto w-full">
        <Link
          to="/home"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>
        <span className="text-xs text-muted-foreground">
          <FlowIcon name={template.icon} className="mr-1 inline h-4 w-4 align-[-2px]" />{template.name} · {safeIndex + 1} / {visibleQuestions.length}
        </span>
      </header>

      <div className="h-0.5 bg-border">
        <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
      </div>

      <main className="flex-1 flex items-center px-6 py-12 max-w-2xl mx-auto w-full">
        <div className="w-full">
          <h1 className="font-display text-2xl md:text-3xl leading-snug">
            {prompt}
            {q.required === false && (
              <span className="ml-2 align-middle text-xs font-normal uppercase tracking-widest text-muted-foreground">
                Optional
              </span>
            )}
          </h1>

          <div className="mt-8">
            {q.type === "text" && (
              <Input
                value={value}
                onChange={(e) => handleChange(e.target.value)}
                placeholder={q.placeholder}
                autoFocus
              />
            )}
            {q.type === "textarea" && (
              <Textarea
                value={value}
                onChange={(e) => handleChange(e.target.value)}
                placeholder={q.placeholder}
                rows={6}
                autoFocus
                className="text-base leading-relaxed"
              />
            )}
            {q.type === "select" && (
              <select
                value={value}
                onChange={(e) => handleChange(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2"
              >
                <option value="">Choose…</option>
                {q.options?.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="mt-8 flex items-center justify-between">
            <Button
              variant="ghost"
              onClick={() => setIndex(Math.max(0, safeIndex - 1))}
              disabled={safeIndex === 0}
            >
              Back
            </Button>
            <Button onClick={handleContinue} disabled={!canContinue || saving}>
              {isLast ? "Finish & reflect" : "Continue"}
            </Button>
          </div>
        </div>
      </main>
    </div>
  );
}
