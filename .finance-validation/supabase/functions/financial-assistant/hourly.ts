type Term = {
  source_id?: unknown;
  effective?: unknown;
  mode?: unknown;
  hourly?: unknown;
  month_only?: unknown;
  carry_hourly?: unknown;
};

export function effectiveIncomeTerm<T extends Term>(terms: readonly T[], source: unknown, day: string) {
  const month = day.slice(0, 7);
  let base: T | undefined;
  let monthly: T | undefined;
  let inherited: T | undefined;

  for (const term of terms) {
    if (term.source_id !== source || typeof term.effective !== 'string' || term.effective > day) continue;
    if (!term.month_only) {
      if (!base || term.effective > String(base.effective)) base = term;
    } else if (term.effective.startsWith(month)) {
      monthly = term;
    } else if (term.carry_hourly && (!inherited || term.effective > String(inherited.effective))) {
      inherited = term;
    }
  }

  const term = monthly ?? base;
  if (!term) return undefined;
  const hourlyBase = !monthly ? base : monthly.carry_hourly === false && base?.mode === 'hourly' ? base : undefined;
  if (!hourlyBase || term.mode !== 'hourly') {
    return {term, rateMonth: String(term.effective).slice(0, 10)};
  }

  const rate = inherited && String(inherited.effective) >= String(hourlyBase.effective) ? inherited : hourlyBase;
  return {term: rate===term ? term : {...term, hourly: rate.hourly} as T, rateMonth: String(rate.effective)};
}
