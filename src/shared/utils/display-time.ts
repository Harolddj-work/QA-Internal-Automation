const timeZone = "Asia/Manila";

const timestamp = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium", timeStyle: "short", timeZone,
});
const day = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone,
});
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone,
});

export function displayTime(value?: string | null) {
  const date = Date.parse(value ?? "");
  return Number.isFinite(date) ? timestamp.format(date) : "\u2014";
}

export function displayDay(value: string) {
  return day.format(new Date(value));
}

export function displayClock(value: Date) {
  return clock.format(value);
}
