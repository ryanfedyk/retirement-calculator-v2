// Kids' school / life milestones (middle school, high school, driver's permit,
// graduation, college) keyed by age. Shared by the client views (horizonUtils)
// and the server-side daily brief, so this module must stay free of client-only
// imports.

export const KID_MILESTONES: Array<{
  age: number;
  monthFn: (birthMonth: number) => number;
  label: string;
  shortLabel: string;
  icon: string;
  note: (name: string) => string;
}> = [
  {
    age: 11, monthFn: () => 8,
    label: "Middle school begins", shortLabel: "Middle school", icon: "🏫",
    note: n => `${n}'s social world shifts dramatically this year. Be the steady anchor while it does.`,
  },
  {
    age: 14, monthFn: () => 8,
    label: "High school begins", shortLabel: "High school", icon: "🎒",
    note: n => `Four years that shape ${n}'s story. Presence over productivity — starting now.`,
  },
  {
    age: 16, monthFn: bm => bm,
    label: "Driver's permit eligible", shortLabel: "Driver's permit", icon: "🚗",
    note: n => `${n} can start driving. Make sure you're free enough to be in that passenger seat.`,
  },
  {
    age: 18, monthFn: () => 5,
    label: "High school graduation", shortLabel: "Graduation", icon: "🎓",
    note: n => `${n} graduates. The chapter you spent your career protecting. You made it.`,
  },
  {
    age: 18, monthFn: () => 8,
    label: "College begins", shortLabel: "College", icon: "🏛️",
    note: n => `${n} leaves for college. Everything you built toward was for this launch.`,
  },
];
