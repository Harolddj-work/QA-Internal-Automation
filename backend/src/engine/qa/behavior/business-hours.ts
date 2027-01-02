import {
  behaviorDaysOfWeek,
  type BehaviorCheckConfig,
  type BehaviorCheckPolicy,
  type BehaviorDayOfWeek,
  type BusinessHoursScheduleConfig,
} from "@qa/backend/contracts/qa/contracts";
import type { SemanticEvaluationResult } from "../matching.ts";
import type { BehaviorCheckOutcome } from "@qa/backend/contracts/execution/results";
import {
  buildOutcome,
  evaluateApprovedAnswers,
  findProhibitedMatch,
  resolveMatchingMethod,
  type BusinessHoursState,
  type ValidateTurnBehaviorsInput,
} from "./shared.ts";

const WEEKDAY_MAP: Record<string, BehaviorDayOfWeek> = {
    sun: "sun",
    mon: "mon",
    tue: "tue",
    wed: "wed",
    thu: "thu",
    fri: "fri",
    sat: "sat",
};


function parseTimeToMinutes(value: string): number {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) {
        throw new Error(`Invalid business hours time "${value}". Expected HH:MM.`);
    }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours === 24 && minutes === 0) {
        return 24 * 60;
    }
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
        throw new Error(`Invalid business hours time "${value}". Expected 00:00–23:59.`);
    }
    return hours * 60 + minutes;
}

function computePreviousCalendarDate(localDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
    if (!match) {
        throw new Error(`Invalid local date "${localDate}".`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const prev = new Date(Date.UTC(year, month - 1, day - 1));
    const y = String(prev.getUTCFullYear()).padStart(4, "0");
    const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
    const d = String(prev.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}


export function evaluateBusinessHoursState(
    schedule: BusinessHoursScheduleConfig,
    now: Date = new Date(),
): BusinessHoursState {
    const timezone = schedule.timezone?.trim();
    if (!timezone) {
        throw new Error("Business hours schedule requires an explicit IANA timezone.");
    }

    let formatter: Intl.DateTimeFormat;
    try {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: timezone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        });
    } catch {
        throw new Error(`Invalid business hours timezone: "${timezone}".`);
    }

    const parts = formatter.formatToParts(now);
    const getPart = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((part) => part.type === type)?.value ?? "";

    const year = getPart("year").padStart(4, "0");
    const month = getPart("month").padStart(2, "0");
    const day = getPart("day").padStart(2, "0");
    const rawHour = getPart("hour");
    const normalizedHour = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
    const minute = getPart("minute").padStart(2, "0");
    const weekdayKey = getPart("weekday").slice(0, 3).toLowerCase();
    const localDay = WEEKDAY_MAP[weekdayKey];
    if (!localDay) {
        throw new Error(`Unable to resolve local weekday for timezone "${timezone}".`);
    }

    const localDate = `${year}-${month}-${day}`;
    const localTime = `${normalizedHour}:${minute}`;
    const currentMinutes = Number(normalizedHour) * 60 + Number(minute);

    const holidaySet = new Set(
        (schedule.holidays ?? []).map((entry) => entry.trim()).filter(Boolean),
    );
    const isHoliday = holidaySet.has(localDate);
    const previousDate = computePreviousCalendarDate(localDate);
    const previousIsHoliday = holidaySet.has(previousDate);
    const dayIndex = behaviorDaysOfWeek.indexOf(localDay);
    const previousDay = behaviorDaysOfWeek[(dayIndex + 6) % 7]!;

    let isOpen = false;
    for (const window of schedule.windows) {
        const startMinutes = parseTimeToMinutes(window.start);
        const endMinutes = parseTimeToMinutes(window.end);

        if (startMinutes < endMinutes) {
            if (
                !isHoliday &&
                window.days.includes(localDay) &&
                currentMinutes >= startMinutes &&
                currentMinutes < endMinutes
            ) {
                isOpen = true;
                break;
            }
        } else if (startMinutes > endMinutes) {
            // Overnight window (e.g., 22:00–06:00):
            // Evening portion checks today's day & holiday; post-midnight checks yesterday's day & holiday.
            if (currentMinutes >= startMinutes) {
                if (!isHoliday && window.days.includes(localDay)) {
                    isOpen = true;
                    break;
                }
            } else if (currentMinutes < endMinutes) {
                if (!previousIsHoliday && window.days.includes(previousDay)) {
                    isOpen = true;
                    break;
                }
            }
        } else {
            // start === end represents a 24-hour window on matching non-holiday days.
            if (!isHoliday && window.days.includes(localDay)) {
                isOpen = true;
                break;
            }
        }
    }

    return {
        isOpen,
        localDate,
        localDay,
        localTime,
        isHoliday,
    };
}

interface LatinLanguageHitDetail {
    lang: string;
    hits: Set<string>;
}


export async function evaluateBusinessHoursCheck(
    check: BehaviorCheckConfig,
    policy: BehaviorCheckPolicy,
    input: ValidateTurnBehaviorsInput,
    sensitiveValues: readonly string[],
    cache: Map<string, SemanticEvaluationResult>,
): Promise<BehaviorCheckOutcome> {
    if (!check.schedule) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected: check.expectedBehavior ?? "Business hours behavior",
            observed: input.observedReply,
            evidenceAvailable: false,
            status: "UNAVAILABLE",
            reason: "Business hours check is missing a schedule configuration.",
            sensitiveValues,
        });
    }

    const resolvedNow = typeof input.now === "function" ? input.now() : (input.now ?? new Date());
    const state = evaluateBusinessHoursState(check.schedule, resolvedNow);
    const branchLabel = state.isOpen ? "open" : "closed";
    const detail: Record<string, string | boolean> = {
        businessHoursState: branchLabel,
        timezone: check.schedule.timezone,
        localDate: state.localDate,
        localDay: state.localDay,
        localTime: state.localTime,
        isHoliday: state.isHoliday,
    };

    const selectedAnswers = state.isOpen
        ? check.openExpectedAnswers?.length
            ? check.openExpectedAnswers
            : check.approvedAnswers
        : check.closedExpectedAnswers?.length
          ? check.closedExpectedAnswers
          : check.approvedAnswers;

    const expected =
        check.expectedBehavior ??
        `Business hours (${branchLabel} at ${state.localDate} ${state.localTime} ${check.schedule.timezone})${selectedAnswers?.length ? `: ${selectedAnswers.join(" | ")}` : ""}`;

    const prohibited = findProhibitedMatch(check.prohibitedPatterns, input.observedReply);
    if (prohibited) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Business hours (${branchLabel}) reply matched prohibited pattern "${prohibited}".`,
            sensitiveValues,
            detail,
        });
    }

    if (selectedAnswers?.length) {
        const matchMethod = resolveMatchingMethod(check, "contains");
        const answerResult = await evaluateApprovedAnswers({
            answers: selectedAnswers,
            observedReply: input.observedReply,
            matchMethod,
            useSemantic: check.useSemantic === true,
            namespace: `business_hours_${branchLabel}`,
            semantic: input.semantic,
            cache,
            sensitiveValues,
        });
        return buildOutcome({
            check,
            policy,
            method: answerResult.methodUsed,
            expected,
            observed: input.observedReply,
            evidenceAvailable: answerResult.evidenceAvailable,
            status: answerResult.status,
            reason:
                answerResult.status === "PASS"
                    ? `Reply matched expected ${branchLabel}-hours messaging (${state.localDate} ${state.localTime} ${check.schedule.timezone}).`
                    : `Business hours state is ${branchLabel} (${state.localDate} ${state.localTime} ${check.schedule.timezone}): ${answerResult.reason}`,
            sensitiveValues,
            detail,
        });
    }

    if (!input.observedReply.trim()) {
        return buildOutcome({
            check,
            policy,
            method: "deterministic",
            expected,
            observed: input.observedReply,
            evidenceAvailable: true,
            status: "FAIL",
            reason: `Business hours state is ${branchLabel}, but the bot reply was empty.`,
            sensitiveValues,
            detail,
        });
    }

    return buildOutcome({
        check,
        policy,
        method: "deterministic",
        expected,
        observed: input.observedReply,
        evidenceAvailable: false,
        status: "REVIEW",
        reason: `Business hours state is ${branchLabel}, but no ${branchLabel} expected answers were configured.`,
        sensitiveValues,
        detail,
    });
}

