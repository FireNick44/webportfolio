export interface Dictionary {
  meta: {
    /** Localised <title> for the home route (SEO: en/de must not share a title). */
    title: string;
  };
  nav: {
    me: string;
    skills: string;
    projects: string;
    contact: string;
    technical: string;
  };
  hero: {
    greeting: string;
    name: string;
    tagline: string;
    scroll: string;
  };
  about: {
    label: string;
    title: string;
    bio: string[];
  };
  skills: {
    label: string;
    title: string;
    subtitle: string;
    hint: string;
    activate: string;
    modeDrag: string;
    modePush: string;
  };
  loader: {
    calibrating: string;
  };
  projects: {
    label: string;
    title: string;
    subtitle: string;
    viewCode: string;
  };
  contact: {
    label: string;
    title: string;
    subtitle: string;
    name: string;
    namePlaceholder: string;
    email: string;
    emailPlaceholder: string;
    message: string;
    messagePlaceholder: string;
    send: string;
    sending: string;
    success: string;
    error: string;
    limited: string;
    invalid: string;
  };
  footer: {
    thanks: string;
    note: string;
    rights: string;
    backToTop: string;
    legal: string;
    privacy: string;
    impressum: string;
    appearance: string;
  };
  notify: {
    backToTopTitle: string;
    backToTopAction: string;
    shuffleTitle: string;
    shuffleBody: string;
    shuffleAction: string;
    dismiss: string;
  };
  menu: {
    open: string;
    close: string;
    theme: string;
    themeLight: string;
    themeDark: string;
    themeDevice: string;
    themeRandom: string;
    language: string;
  };
}
