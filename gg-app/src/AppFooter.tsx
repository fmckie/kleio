import { theme } from "./theme";
import {
  cycleThinking,
  workspaceProductName,
  type WorkspaceMode,
  type AgentState,
  type BackgroundTask,
  type ModelOption,
} from "./agent";
import { ModelTrigger, type ModelTab } from "./ModelPanel";
import { RunningSchedulesButton } from "./RunningSchedulesButton";
import type { Routine } from "./useRoutines";
import { ContextButton } from "./ContextButton";
import { BackgroundTasksButton } from "./BackgroundTasksButton";
import { ShimmerText } from "./ShimmerText";
import { FooterSkeleton } from "./Skeleton";
import { isPhone } from "./platform";
import { canHostHere } from "./kleio/thisMac";
import { providerLabel } from "./provider-labels";

// Vertical divider between footer segments (mirrors the TUI's ` \u2502 ` in
// border color). Rendered between adjacent groups, never leading/trailing.
function FooterSep(): React.ReactElement {
  return (
    <span className="footer-sep" style={{ color: theme.border }}>
      {"\u2502"}
    </span>
  );
}

// Thinking-tier color, mirroring the ggcoder TUI footer's getThinkingColor:
// warmer/more saturated as the tier rises; xhigh/max are "max power" hot pink.
const MAX_POWER_COLOR = "#db2777";

const MAX_POWER_SHIMMER = "#f472b6";

// kleio: the approved bars beside the level, one more per step. Off has none,
// and Ultra has none because the mockup stops at max.
const EFFORT_BARS: Record<string, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };

function thinkingColor(level: string | null | undefined): string {
  if (!level) return theme.textDim;
  if (level === "low") return theme.textMuted;
  if (level === "medium") return theme.accent;
  if (level === "high") return theme.warning;
  return MAX_POWER_COLOR; // xhigh / max
}

export function AppFooter({
  workspaceMode,
  hydrated,
  state,
  runningTaskCount,
  tasks,
  schedules,
  stopSchedule,
  contextPct,
  running,
  models,
  helperLocked,
  modelPanel,
}: {
  workspaceMode: WorkspaceMode;
  hydrated: boolean;
  state: AgentState | null;
  runningTaskCount: number;
  tasks: BackgroundTask[];
  schedules: readonly Routine[];
  stopSchedule: (id: string) => void;
  contextPct: number;
  running: boolean;
  models: ModelOption[];
  helperLocked: boolean;
  modelPanel: {
    tab: ModelTab | null;
    panelId: string;
    onToggle: (tab: ModelTab, trigger: HTMLButtonElement) => void;
    /** The level being tried in the panel; undefined when none is. */
    previewLevel?: string | null;
  };
}) {
  const destination =
    workspaceMode === "chat" && canHostHere() && state?.provider
      ? state.provider === "local"
        ? models.find((m) => m.id === state.model && m.provider === "local")?.endpoint
        : providerLabel(state.provider)
      : null;
  return (
    <div
      className={`footer${workspaceMode !== "code" ? " footer-chat" : ""}`}
      style={{ color: theme.footerText }}
    >
      {!hydrated ? (
        <FooterSkeleton />
      ) : (
        <>
          {workspaceMode === "motion" ? (
            <span className="footer-left footer-reveal" style={{ color: theme.textDim }}>
              Motion Agent
            </span>
          ) : workspaceMode === "chat" ? (
            <span className="footer-left footer-reveal" style={{ color: theme.textDim }}>
              {state?.chatAgent === "therapist"
                ? "Therapist Agent"
                : state?.chatAgent === "research"
                  ? "Research Agent"
                  : "General Agent"}
            </span>
          ) : (
            <span className="footer-left footer-reveal">
              {runningTaskCount > 0 && <BackgroundTasksButton tasks={tasks} />}
              {schedules.length > 0 && (
                <>
                  {runningTaskCount > 0 && <FooterSep />}
                  <RunningSchedulesButton schedules={schedules} onStop={stopSchedule} />
                </>
              )}
              {state?.planMode && (
                <>
                  {(runningTaskCount > 0 || schedules.length > 0) && <FooterSep />}
                  <span className="footer-plan">
                    <ShimmerText base={theme.secondary} bright="#ddd6fe">
                      {"\u25C6 plan mode"}
                    </ShimmerText>
                  </span>
                </>
              )}
            </span>
          )}
          <span className="footer-right footer-reveal">
            <ContextButton pct={contextPct} />
            <FooterSep />
            {(state?.supportedThinkingLevels?.length ?? 0) > 0 &&
              (() => {
                // While the Model panel is open it owns the level: this control
                // shows the one being tried and waits for Cancel or Use model.
                const previewing = modelPanel.tab !== null;
                const level =
                  previewing && modelPanel.previewLevel !== undefined
                    ? modelPanel.previewLevel
                    : (state?.thinkingLevel ?? null);
                // The word is its own element: the phone shows the bars and the level.
                const label = (
                  <>
                    <span className="thinking-word">Thinking </span>
                    {level ?? "off"}
                  </>
                );
                const maxPower = level === "xhigh" || level === "max";
                // Reasoning level is baked into the request the run is already
                // streaming, so a mid-turn cycle changes nothing about it and
                // silently disagrees with what the footer shows. Lock it like
                // the model pickers, and say why rather than going inert.
                const locked = running;
                return (
                  <>
                    <button
                      className="thinking-toggle"
                      // The session colours the label by level in CSS.
                      data-level={level ?? "off"}
                      data-preview={previewing ? "" : undefined}
                      style={{
                        color: locked ? theme.textDim : thinkingColor(level),
                        fontWeight: level === "high" ? 600 : 400,
                      }}
                      title={
                        locked
                          ? "Can't change reasoning level while the agent is running — cancel the run or wait for it to finish"
                          : previewing
                            ? "Set in the Model panel while it is open"
                            : "Cycle reasoning level"
                      }
                      disabled={locked || previewing}
                      onClick={() => void cycleThinking()}
                    >
                      {level && EFFORT_BARS[level] ? (
                        <span className="effort-mark" aria-hidden="true">
                          {Array.from({ length: EFFORT_BARS[level] }, (_, bar) => (
                            <i key={bar} />
                          ))}
                        </span>
                      ) : null}
                      {maxPower && !locked ? (
                        <ShimmerText base={MAX_POWER_COLOR} bright={MAX_POWER_SHIMMER}>
                          {label}
                        </ShimmerText>
                      ) : (
                        label
                      )}
                    </button>
                    <FooterSep />
                  </>
                );
              })()}
            <span className="model-anchor">
              <span className="model-label" style={{ color: theme.text }}>
                {destination ? `Messages to ${destination}` : "Kleio"}
              </span>
              <ModelTrigger
                models={models}
                currentModel={state?.model ?? ""}
                disabled={running}
                title={`Switch ${workspaceMode === "chat" ? "Kleio" : workspaceProductName(workspaceMode)}'s model`}
                open={modelPanel.tab === "kleio"}
                panelId={modelPanel.panelId}
                onToggle={(trigger) => modelPanel.onToggle("kleio", trigger)}
              />
            </span>
            {workspaceMode === "code" && !isPhone() && (
              <>
                <FooterSep />
                <span className="model-anchor">
                  <span className="model-label" style={{ color: theme.ken }}>
                    Helper
                  </span>
                  <ModelTrigger
                    models={models}
                    currentModel={state?.kenModel ?? state?.model ?? ""}
                    disabled={helperLocked}
                    title={
                      state?.kenModelOverride
                        ? "Switch Helper's pinned model"
                        : "Helper follows Kleio's model"
                    }
                    open={modelPanel.tab === "helper"}
                    panelId={modelPanel.panelId}
                    onToggle={(trigger) => modelPanel.onToggle("helper", trigger)}
                  />
                </span>
              </>
            )}
          </span>
        </>
      )}
    </div>
  );
}
