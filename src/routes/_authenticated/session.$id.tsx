import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { invokeFunction } from "@/lib/invoke-function";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Mountain, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { FlowIcon } from "@/lib/flow-icon";
export const Route = createFileRoute("/_authenticated/session/$id")({
  head: () => ({ meta: [{ title: "Reflection — The Ascent" }] }),
  component: SessionResults,
});
type ScriptureConnection = { reference: string; text: string; why_it_fits: string };
type Analysis = {
  headline: string;
  affirmation: string;
  insight: string;
  // Not guaranteed to already be well-formed — the AI's tool call can come back
  // malformed. Always check with isValidScriptureConnection() before rendering.
  scripture_connection: unknown;
  themes: string[];
  reflective_question: string;
  suggested_action: string;
  _fallback?: boolean;
};
type SessionRow = {
  id: string;
  title: string | null;
  responses_json: Record<string, string>;
  ai_analysis_json: Analysis | null;
  status: string;
  completed_at: string | null;
  flow_templates: { name: string; icon: string | null; questions_json: { id?: string; order?: number; prompt: string }[] } | null;
};
// The AI's scripture pick isn't schema-guaranteed to come back as a clean object —
// it can arrive as a raw/garbled string (e.g. a broken tool-call fragment) or as an
// object missing "text". This is the one place we trust that it's actually usable.
function isValidScriptureConnection(sc: unknown): sc is ScriptureConnection {
  const text = (sc as Record<string, unknown>).text;
  return (
    !!sc &&
    typeof sc === "object" &&
    typeof (sc as Record<string, unknown>).reference === "string" &&
    typeof text === "string" &&
    text.trim().length > 0
  );
}
const FALLBACK_HEADLINE = "Thank you for showing up.";
function isFallbackAnalysis(a: Analysis | null): boolean {
  return !!a && (a._fallback === true || a.headline === FALLBACK_HEADLINE);
}
function SessionResults() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const regenerate = async () => {
    setRetrying(true);
    try {
      const refreshed = await invokeFunction<Analysis>("analyze-flow", { sessionId: id });
      if (refreshed && typeof refreshed === "object" && "headline" in refreshed) {
        setSession((prev) => (prev ? { ...prev, ai_analysis_json: refreshed } : prev));
        if (isFallbackAnalysis(refreshed)) toast.error("Still couldn't generate a reflection. Try again in a moment.");
      }
    } catch (err) {
      console.error("[session] regenerate failed", err);
      toast.error(err instanceof Error ? err.message : "Could not regenerate reflection");
    } finally {
      setRetrying(false);
    }
  };
  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("flow_sessions")
        .select("id,title,responses_json,ai_analysis_json,status,completed_at,flow_templates(name,icon,questions_json)")
        .eq("id", id)
        .maybeSingle();
      if (error || !data) {
        toast.error("Reflection not found");
        navigate({ to: "/home" });
        return;
      }
      const row = data as unknown as SessionRow;
      setSession(row);
      setLoading(false);
      // Backfill missing/malformed scripture verse data for older sessions.
      // (Previously this only fired when scripture_connection was a well-formed
      // object missing "text" — a raw/garbled string silently skipped this check
      // and never got repaired. Now anything that isn't valid triggers a repair call.)
      if (isFallbackAnalysis(row.ai_analysis_json)) {
        await regenerate();
        return;
      }
      const sc = row.ai_analysis_json?.scripture_connection;
      if (row.ai_analysis_json && !isValidScriptureConnection(sc)) {
        try {
          const refreshed = await invokeFunction<Analysis>("analyze-flow", { sessionId: id });
          if (refreshed && typeof refreshed === "object" && "scripture_connection" in refreshed) {
            setSession({ ...row, ai_analysis_json: refreshed });
          }
        } catch (err) {
          console.error("[session] scripture backfill failed", err);
        }
      }
    })();
  }, [id, navigate]);
  if (loading || !session) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Loading…</div>;
  }
  const a = session.ai_analysis_json;
  const questions = session.flow_templates?.questions_json ?? [];
  const scripture = a?.scripture_connection;
  return (
    <div className="min-h-screen text-foreground">
      <header className="px-6 py-5 flex items-center justify-between max-w-2xl mx-auto">
        <Link to="/home" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>
        <span className="text-xs text-muted-foreground">
          <FlowIcon name={session.flow_templates?.icon} className="mr-1 inline h-4 w-4 align-[-2px]" />{session.flow_templates?.name}
        </span>
      </header>
      <main className="max-w-2xl mx-auto px-6 pb-20">
        {a ? (
          <article className="space-y-8">
            <div className="flex items-center gap-2 text-primary text-sm">
              <Sparkles className="h-4 w-4" /> A reflection for you
            </div>
            <h1 className="font-display text-3xl md:text-4xl leading-tight tracking-tight">{a.headline}</h1>
            <p className="text-lg leading-relaxed text-foreground/90 italic">{a.affirmation}</p>
            {isFallbackAnalysis(a) && (
              <Button onClick={regenerate} disabled={retrying} variant="outline">
                {retrying ? "Trying again…" : "Try again"}
              </Button>
            )}
            <section>
              <h2 className="text-xs uppercase tracking-wider text-muted-foreground">Insight</h2>
              <p className="mt-2 text-base leading-relaxed">{a.insight}</p>
            </section>
            {isValidScriptureConnection(scripture) && (
              <section className="rounded-lg border border-primary/30 bg-primary/5 p-5">
                <h2 className="text-xs uppercase tracking-wider text-primary">Scripture</h2>
                <p className="mt-2 font-display text-lg italic leading-relaxed">"{scripture.text}"</p>
                <p className="mt-2 text-sm text-muted-foreground">— {scripture.reference}</p>
                <p className="mt-3 text-sm leading-relaxed">{scripture.why_it_fits}</p>
              </section>
            )}
            {a.themes?.length > 0 && (
              <section>
                <h2 className="text-xs uppercase tracking-wider text-muted-foreground">Themes</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {a.themes.map((t) => (
                    <span key={t} className="rounded-full bg-secondary px-3 py-1 text-xs">{t}</span>
                  ))}
                </div>
              </section>
            )}
            <section>
              <h2 className="text-xs uppercase tracking-wider text-muted-foreground">Sit with this</h2>
              <p className="mt-2 font-display text-xl leading-snug">{a.reflective_question}</p>
            </section>
            <section>
              <h2 className="text-xs uppercase tracking-wider text-muted-foreground">One step</h2>
              <p className="mt-2 text-base leading-relaxed">{a.suggested_action}</p>
            </section>
            <div className="flex gap-3 pt-6">
              <Button asChild variant="outline">
                <Link to="/home">Back to home</Link>
              </Button>
              <Button asChild>
                <Link to="/home">Start another</Link>
              </Button>
            </div>
          </article>
        ) : (
          <div className="mt-10 text-center text-muted-foreground">
            <Mountain className="h-8 w-8 mx-auto" />
            <p className="mt-4">This reflection hasn't been analyzed yet.</p>
          </div>
        )}
        <details className="mt-12 border-t border-border pt-6">
          <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
            View your answers
          </summary>
          <div className="mt-4 space-y-4">
            {questions.map((q) => {
              const ans = session.responses_json?.[q.id ?? `q${q.order}`];
              if (!ans) return null;
              return (
                <div key={q.id ?? `q${q.order}`}>
                  <p className="text-xs text-muted-foreground">{q.prompt}</p>
                  <p className="mt-1 text-sm whitespace-pre-wrap">{ans}</p>
                </div>
              );
            })}
          </div>
        </details>
      </main>
    </div>
  );
}
