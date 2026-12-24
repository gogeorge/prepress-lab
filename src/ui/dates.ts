const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dayTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const formatDay = (iso: string) => day.format(new Date(iso));
export const formatTime = (iso: string) => dayTime.format(new Date(iso));
