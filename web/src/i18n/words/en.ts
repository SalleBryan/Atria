/** What the entry pages and the patient app say, and what the console shares with them. */
export default import.meta.glob(
  "../locales/en/{account,children,common,feedback,findCare,home,landing,legal,myData,people,signIn,signUp,visitPage,visits}.json",
  {
    eager: true,
    import: "default",
  },
);
