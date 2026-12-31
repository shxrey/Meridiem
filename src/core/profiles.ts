import type { MeridiemSettings } from '../types';

export type ProfileSettings = Pick<
  MeridiemSettings,
  'sections' | 'showSleepAndWater' | 'logMealHistory'
>;

export interface Profile extends ProfileSettings {
  name: string;
  about: string;
  isRecommended?: true;
}

const OFF = { schedule: false, study: false, expenses: false, journal: false, pictures: false };

/** Starting points for what a day's note has. They never touch goals, habits, tasks or notes. */
export const PROFILES: readonly Profile[] = [
  {
    name: 'Minimal',
    about: 'Big 3, to-dos and the day’s numbers.',
    isRecommended: true,
    sections: OFF,
    showSleepAndWater: false,
    logMealHistory: false,
  },
  {
    name: 'Athlete',
    about: 'Adds a meals table, sleep and water.',
    sections: OFF,
    showSleepAndWater: true,
    logMealHistory: true,
  },
  {
    name: 'Student',
    about: 'Schedule, study hours by subject, and spending.',
    sections: { ...OFF, schedule: true, study: true, expenses: true },
    showSleepAndWater: false,
    logMealHistory: false,
  },
  {
    name: 'Full',
    about: 'Everything, with a morning and evening journal and photos.',
    sections: { schedule: true, study: true, expenses: true, journal: true, pictures: true },
    showSleepAndWater: true,
    logMealHistory: true,
  },
];

export function profileSettings(profile: Profile): ProfileSettings {
  const { sections, showSleepAndWater, logMealHistory } = profile;
  return { sections: { ...sections }, showSleepAndWater, logMealHistory };
}

/** The profile these settings still match, or `null` once something was changed by hand. */
export function currentProfile(settings: ProfileSettings): Profile | null {
  const key = ({ sections, showSleepAndWater, logMealHistory }: ProfileSettings): string => {
    const { schedule, study, expenses, journal, pictures } = sections;
    return [schedule, study, expenses, journal, pictures, showSleepAndWater, logMealHistory].join();
  };
  return PROFILES.find((profile) => key(profile) === key(settings)) ?? null;
}
