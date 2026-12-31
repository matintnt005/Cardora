import type { Lang } from '../types/vocab';

type TranslationFn1 = (a: number) => string;
type TranslationFn1Str = (a: string) => string;
type TranslationFn2 = (a: number, b: number) => string;

export interface Translations {
  brandName: string;
  navOrbit: string;
  navStudy: string;
  navAdd: string;
  navLibrary: string;
  heroTitleStart: string;
  heroTitleItalic: string;
  heroTitleEnd: string;
  heroSubtitle: string;
  authHeroSubtitle: string;
  appTitle: string;
  authSub: string;
  login: string;
  signup: string;
  usernameLabel: string;
  passwordLabel: string;
  continueBtn: string;
  editUsername: string;
  securityNote: string;
  createAccount: string;
  hello: string;
  logout: string;
  genderLabel: string;
  genderFemale: string;
  genderMale: string;
  orbitPause: string;
  orbitResume: string;
  orbitClickHint: string;
  orbitEmptyTitle: string;
  orbitEmptySub: string;
  orbitSampleLabel: string;
  stageLegendLabel: string;
  stageLabel: TranslationFn1;
  tapToFlipCard: string;
  openInDeck: string;
  closeCard: string;
  addStarterPack: string;
  addingStarterPack: string;
  cardsCount: TranslationFn1;
  activeLabel: string;
  masteredLabel: string;
  createYourCards: string;
  categoriesLabel: string;
  all: string;
  noCategory: string;
  newCategoryPlaceholder: string;
  addingToAll: string;
  addingToCategory: TranslationFn1Str;
  wordLabel: string;
  meaningLabel: string;
  hintFlip: string;
  hintShortcuts: string;
  hintEmptyCategory: string;
  hintNoCards: string;
  prevBtn: string;
  shuffleBtn: string;
  nextBtn: string;
  pronounceAria: string;
  wordFieldLabel: string;
  wordPlaceholder: string;
  dictionarySearch: string;
  meaningFieldLabel: string;
  meaningPlaceholder: string;
  categoryFieldLabel: string;
  addCard: string;
  addStudioTitle: string;
  libraryTitle: string;
  searchPlaceholder: string;
  searchNoResults: string;
  errNeedBoth: string;
  save: string;
  cancel: string;
  editAria: string;
  editWordAria: string;
  showInLibrary: string;
  deleteAria: string;
  focusAria: string;
  removeCatAria: string;
  manageCategoriesAria: string;
  typeWordFirst: string;
  searching: string;
  synonyms: string;
  clickDefToFill: string;
  nothingFound: string;
  notFoundDict: string;
  dictNetworkBlocked: string;
  needUsername: string;
  needBothAuth: string;
  usernameTaken: string;
  wrongCredentials: string;
  invalidUsername: string;
  passwordTooShort: string;
  tooManyRequests: string;
  blurPasswordAria: string;
  revealPasswordAria: string;
  networkError: string;
  unknownAuthError: TranslationFn1Str;
  exportPdf: string;
  generatingPdf: string;
  generatingPdfProgress: TranslationFn2;
  printTitle: string;
  printSub: TranslationFn1;
  bulkToggle: string;
  bulkFormatHint: string;
  bulkConfirm: string;
  bulkEmptyError: string;
  bulkAddedCount: TranslationFn1;
  bulkSkippedCount: TranslationFn1;
  bulkFailed: string;
  markReviewedLabel: TranslationFn2;
  masteredTitle: string;
  masteredEmpty: string;
  unmasterAria: string;
  autoCategorizeBtn: string;
  autoCategorizeProgress: TranslationFn2;
  autoCategorizeDone: TranslationFn1;
  autoCategorizeNone: string;
  catNoun: string;
  catVerb: string;
  catAdjective: string;
  catAdverb: string;
  catIdiom: string;
  catMisc: string;
  deckCompleted: string;
  startTodaysReview: TranslationFn1;
  reviewDeckBtn: string;
  allCaughtUp: string;
  categorySelectLabel: string;
  moreDetails: string;
  hideDetails: string;
  phoneticLabel: string;
  phoneticPlaceholder: string;
  partOfSpeechLabel: string;
  partOfSpeechPlaceholder: string;
  exampleLabel: string;
  examplePlaceholder: string;
  synonymsInputPlaceholder: string;
  antonymsLabel: string;
  antonymsInputPlaceholder: string;
  notesLabel: string;
  notesPlaceholder: string;
  addTagBtn: string;
  duplicateFound: TranslationFn1Str;
  viewEditDuplicate: string;
  examplesHeader: string;
  clickExampleToFill: string;
  clickSynAntToToggle: string;
  selectTopSyns: string;
  applySelectedToCard: string;
  appliedToCardCount: TranslationFn1;
  quickAddMeaningPlaceholder: string;
  quickAddSave: string;
  quickAddWordAria: TranslationFn1Str;
  autoEnrichBtn: string;
  autoEnriching: string;
  autoEnrichedDone: string;
  autoEnrichFailed: string;
  enrichRowAria: string;
  editCardTitle: string;
  filterCategoryAll: string;
  statusAll: string;
  statusDue: string;
  statusLearning: string;
  statusMastered: string;
  statusHardest: string;
  statusMissing: string;
  sortNewest: string;
  sortAZ: string;
  sortLeastReviewed: string;
  sortMostMissed: string;
  backupJson: string;
  exportCsv: string;
  masteredBadge: string;
  dueNowBadge: string;
  lapsesCount: TranslationFn1;
  queueDueToday: string;
  queueHardest: string;
  queueBrowseAll: string;
  dailyGoalLabel: string;
  sessionProgressLabel: TranslationFn2;
  continueStudying: string;
  dueCompleteTitle: string;
  dueCompleteSub: string;
  statDueToday: string;
  statCompletedToday: string;
  statStreak: string;
  statHardest: string;
  streakDays: TranslationFn1;
  modeFlashcard: string;
  modeReverse: string;
  modeQuiz: string;
  subModeTyping: string;
  subModeChoices: string;
  againBtn: string;
  gotItLabel: TranslationFn2;
  hintBtn: string;
  checkBtn: string;
  typeWordPlaceholder: string;
  correctFeedback: string;
  incorrectFeedback: TranslationFn1Str;
  chooseMeaningPrompt: string;
  accentUS: string;
  accentUK: string;
  speedNormal: string;
  speedSlow: string;
  autoPronounce: string;
  audioSettingsAria: string;
  voiceGenderFemale: string;
  voiceGenderMale: string;
  voiceGenderLabel: string;
  audioAccentLabel: string;
  audioSpeedLabel: string;
  bulkAddShort: string;
  smartToolsBtn: string;
  exportBtn: string;
  exportFiltersToggle: string;
  exportFiltersAllSummary: string;
  exportFiltersActiveCount: TranslationFn1;
  reorderCategoriesAria: string;
  reorderCategoriesTitle: string;
  reorderCategoriesHint: string;
  reorderCategoriesEmpty: string;
  moveUpAria: string;
  moveDownAria: string;
  resetAZBtn: string;
  doneBtn: string;
  catSortCustom: string;
  swipeGotItHint: string;
  swipeAgainHint: string;
  reviewShortcutsHint: string;
  swipeMobileHint: string;
  showMoreRemaining: TranslationFn1;
  showAllBtn: string;
  bulkEnrichBtn: TranslationFn1;
  bulkEnrichProgress: TranslationFn2;
  bulkEnrichCounts: TranslationFn2;
  bulkEnrichPause: string;
  bulkEnrichRateLimitWait: TranslationFn1;
  bulkEnrichRateLimitedPaused: string;
  bulkEnrichOfflineNotice: string;
  bulkEnrichSummary: TranslationFn2;
  bulkEnrichRetrySkipped: TranslationFn1;
  bulkEnrichAllDone: string;
  newPerDayLabel: string;
  newTodayLabel: TranslationFn2;
  extraNewBadge: TranslationFn1;
  backlogSummary: TranslationFn2;
  learnMoreNewBtn: TranslationFn1;
  alreadyKnowBtn: string;
  progressChartTitle: string;
  progressToggleLabel: string;
  range7Days: string;
  range30Days: string;
  legendScheduled: string;
  legendNew: string;
  legendExtra: string;
  goalLineLabel: TranslationFn1;
  kpiTotalReviewed: string;
  kpiNewWords: string;
  kpiActiveDays: string;
  kpiDailyAvg: string;
  noActivityDay: string;
  masteredShortLabel: string;
  categoriesToggleLabel: string;
  categoriesCountBadge: TranslationFn1;
  startTodaysReviewSmart: TranslationFn2;
  modeFlashcardShort: string;
  modeFlashcardDir: string;
  modeReverseShort: string;
  modeReverseDir: string;
  activeFilterHint: TranslationFn1Str;
  collapseCategoriesAria: string;
  usernameOrEmailLabel: string;
  usernameOrEmailPlaceholder: string;
  forgotCredentialsLink: string;
  recoveryModalTitle: string;
  recoveryModalSub: string;
  recoveryTabReset: string;
  recoveryTabFindUser: string;
  recoveryKeyLabel: string;
  recoveryKeyPlaceholder: string;
  optionalIdentifierLabel: string;
  optionalIdentifierPlaceholder: string;
  newPasswordLabel: string;
  currentPasswordLabel: string;
  confirmPasswordLabel: string;
  resetPasswordButton: string;
  findUsernameButton: string;
  foundUsernameTitle: string;
  fillUsernameAndLogin: string;
  alsoResetPassword: string;
  findUserEmailHint: TranslationFn1Str;
  resetSuccessTitle: string;
  resetSuccessSub: string;
  loginNowButton: string;
  copyKey: string;
  keyCopied: string;
  downloadBackupTxt: string;
  signupKeyTitle: string;
  signupKeySub: string;
  signupKeyWarning: string;
  optionalLinkEmailLabel: string;
  optionalLinkEmailPlaceholder: string;
  linkEmailNowButton: string;
  emailLinkedConfirm: string;
  savedKeyEnterApp: string;
  securitySettingsTitle: string;
  securitySettingsSub: string;
  securitySettingsAria: string;
  securityStatusProtected: string;
  securityStatusMissing: string;
  securityTabKey: string;
  securityTabEmail: string;
  securityTabPassword: string;
  generateKeyButton: string;
  regenerateKeyButton: string;
  recoveryKeyHint: string;
  recoveryKeyRegenWarning: string;
  recoveryKeyShownOnce: string;
  emailLinkedLabel: string;
  emailNotLinkedLabel: string;
  accountEmailHint: string;
  saveEmailButton: string;
  removeEmailButton: string;
  emailSavedMsg: string;
  emailRemovedMsg: string;
  changePasswordButton: string;
  passwordChangedMsg: string;
  invalidEmailErr: string;
  emailAlreadyTakenErr: string;
  invalidRecoveryKeyErr: string;
  wrongCurrentPasswordErr: string;
  weakNewPasswordErr: string;
  passwordMismatchErr: string;
  tooManyAttemptsErr: string;
  genericRecoveryErr: string;
  // Upgraded Bulk Add
  bulkDefaultCategoryLabel: string;
  bulkNewCatBtn: string;
  bulkNewCatPlaceholder: string;
  bulkFormatGuideToggle: string;
  bulkFormatGuidePipeLabel: string;
  bulkFormatGuideTaggedLabel: string;
  bulkFormatGuideEnrichLabel: string;
  bulkPasteSample: string;
  bulkMergeToggleLabel: string;
  bulkMergeToggleHint: string;
  bulkPreviewTitle: string;
  bulkPreviewNew: TranslationFn1;
  bulkPreviewUpdates: TranslationFn1;
  bulkPreviewMeanings: TranslationFn1;
  bulkPreviewSyns: TranslationFn1;
  bulkPreviewAnts: TranslationFn1;
  bulkPreviewCats: TranslationFn1;
  bulkPreviewSkipped: TranslationFn1;
  bulkPreviewMore: TranslationFn1;
  bulkBadgeNew: string;
  bulkBadgeUpdate: string;
  bulkResultSummary: (added: number, updated: number, skipped: number) => string;
  bulkNoChangesNotice: string;
  // Progress By Category & Word Levels
  progressTabDaily: string;
  progressTabCategory: string;
  progressTabLevels: string;
  catInsightsTracked: string;
  catInsightsStrongest: string;
  catInsightsNeedsFocus: string;
  catSortLabel: string;
  catSortMostWords: string;
  catSortLowestMastery: string;
  catSortHighestMastery: string;
  catSortMostDue: string;
  catWordsCount: TranslationFn1;
  catLegendMastered: string;
  catLegendLearning: string;
  catLegendNew: string;
  catStatDue: TranslationFn1;
  catStatHard: TranslationFn1;
  catActionLevels: string;
  catActionStudy: string;
  catEmptyTitle: string;
  catEmptySub: string;
  levelFilterLabel: string;
  levelFilterAll: string;
  levelStageNew: string;
  levelStageLearning: string;
  levelStageFamiliar: string;
  levelStageStrong: string;
  levelStageMastered: string;
  levelStageHardest: string;
  levelStageHardestHint: string;
  levelEmptySub: string;
  levelStudySelected: string;
  levelSummaryMastery: (mastered: number, total: number, pct: number) => string;
  // Smart Auto-Enrich
  bulkEnrichIncludeDone: string;
  bulkEnrichSummaryCounts: (targets: number, skipped: number) => string;
  // Unified Export Filter Panel
  exportPanelToggle: string;
  exportPanelTitle: string;
  exportCategoriesLabel: string;
  exportAllCategories: string;
  exportUncategorized: string;
  exportLevelsLabel: string;
  exportAllLevels: string;
  exportLevelNew: string;
  exportLevelLearning: string;
  exportLevelFamiliar: string;
  exportLevelMastered: string;
  exportLevelHard: string;
  exportMatchedCount: TranslationFn1;
  exportNoMatch: string;
  // Mind Stream Mastered Sky
  skyMasteredCount: TranslationFn1;
  skyNextWave: string;
  // Daily Memory Trail
  trailTitle: string;
  trailToday: string;
  trailYesterday: string;
  trailPrevDayAria: string;
  trailNextDayAria: string;
  trailFilterAll: string;
  trailFilterNew: string;
  trailFilterReviewed: string;
  trailFilterMastered: string;
  trailFilterHard: string;
  trailWordCount: TranslationFn1;
  trailEmptyTitle: string;
  trailEmptySub: string;
  trailEmptyNoWordsTracked: (count: number) => string;
  trailQuickReviewBtn: TranslationFn1;
  trailExitDayReview: string;
  trailDayReviewBadge: (dateLabel: string, count: number) => string;
  trailStatusNew: string;
  trailStatusReviewed: string;
  trailStatusMastered: string;
  trailStatusHard: string;
  trailShowLess: string;
  trailShowMore: string;
  // Phase 3A: AI Study Pack, Nightly Audio Loop, Collocations, YouGlish, Cloze & Memory Hook
  aiPackBtn: string;
  aiPackTitle: string;
  aiPackSubtitle: string;
  aiPackTplStory: string;
  aiPackTplGame: string;
  aiPackTplVisual: string;
  aiPackTplProduction: string;
  aiPackTplDialogue: string;
  aiPackCopyBtn: string;
  aiPackCopied: string;
  aiPackDownloadMd: string;
  aiPackDownloadTxt: string;
  aiPackPreviewShow: string;
  aiPackPreviewHide: string;
  listenLoopBtn: TranslationFn1;
  listenLoopPause: string;
  listenLoopResume: string;
  listenLoopNext: string;
  listenLoopStop: string;
  listenLoopProgress: (cur: number, total: number, word: string) => string;
  listenLoopRecallHint: string;
  collocationsBtn: string;
  collocationsLoading: string;
  collocationsAdded: string;
  collocationsNone: string;
  collocationsOffline: string;
  collocationsError: string;
  youglishTooltip: string;
  youglishShort: string;
  clozeHideAria: string;
  clozeShowAria: string;
  clozeBlankTitle: string;
  mnemonicLabel: string;
  mnemonicPlaceholder: string;
  mnemonicBadge: string;
}

export const translations: Record<Lang, Translations> = {
  fa: {
    brandName: 'Cardora',
    navOrbit: 'جریان ذهن',
    navStudy: 'مرور کارت',
    navAdd: 'افزودن',
    navLibrary: 'کتابخانه',
    heroTitleStart: 'Keep WORDS in here and in your ',
    heroTitleItalic: 'mind',
    heroTitleEnd: '.',
    heroSubtitle: 'هر ذره‌ی طلایی که از ذهن برمی‌خیزد یک واژه‌ی واقعی از مجموعه توست — روی هر ذره بزن تا به‌شکل کارت ثابت باز شود.',
    authHeroSubtitle: 'وارد حساب کاربری شو یا حساب بساز تا واژگان شخصی تو ذخیره و در جریان زنده ذهنت روشن شوند.',
    appTitle: 'Cardora',
    authSub: 'برای ذخیره‌ی کارت‌هات وارد شو یا حساب بساز',
    login: 'ورود',
    signup: 'ثبت‌نام',
    usernameLabel: 'یوزرنیم',
    passwordLabel: 'پسورد',
    continueBtn: 'ادامه',
    editUsername: 'ویرایش یوزرنیم',
    securityNote: 'حساب و واژه‌های تو به‌صورت امن ذخیره می‌شن.',
    createAccount: 'ساخت حساب',
    hello: 'سلام، ',
    logout: 'خروج',
    genderLabel: 'پرتره',
    genderFemale: 'زن',
    genderMale: 'مرد',
    orbitPause: 'توقف ذرات',
    orbitResume: 'حرکت ذرات',
    orbitClickHint: 'روی هر ذره‌ی نورانی کلیک کن تا به‌صورت کارت ثابت باز شود',
    orbitEmptyTitle: 'ذهن تو منتظر اولین ذره‌ی واژه است',
    orbitEmptySub: 'از فرم پایین کلمه‌ی جدید اضافه کن تا به‌صورت ذره‌ی طلایی از ذهن برانگیخته شود.',
    orbitSampleLabel: 'پیش‌نمایش',
    stageLegendLabel: '5 مرحله مرور:',
    stageLabel: (n) => `مرحله ${n + 1}`,
    tapToFlipCard: 'برای دیدن معنی روی کارت بزن',
    openInDeck: 'مرور در دسته',
    closeCard: 'بستن',
    addStarterPack: 'افزودن 6 واژه‌ی نمونه برای شروع',
    addingStarterPack: 'در حال افزودن...',
    cardsCount: (n) => `${n} کارت`,
    activeLabel: 'در حال مرور',
    masteredLabel: 'یادگرفته‌شده',
    createYourCards: 'کارت‌های خودت رو بساز',
    categoriesLabel: 'دسته‌بندی‌ها',
    all: 'همه',
    noCategory: 'بدون دسته',
    newCategoryPlaceholder: 'نام دسته جدید',
    addingToAll: 'کارت جدید بدون دسته اضافه می‌شه',
    addingToCategory: (name) => `کارت جدید به دسته «${name}» اضافه می‌شه`,
    wordLabel: 'کلمه',
    meaningLabel: 'معنی',
    hintFlip: 'روی کارت بزن یا Space را فشار بده تا معنی را ببینی',
    hintShortcuts: 'Space: برگرداندن · ←/→: قبلی/بعدی · P: تلفظ',
    hintEmptyCategory: 'کارتی توی این دسته نیست',
    hintNoCards: 'هنوز کارتی نساخته‌ای — از بخش افزودن شروع کن',
    prevBtn: 'قبلی',
    shuffleBtn: 'مخلوط',
    nextBtn: 'بعدی',
    pronounceAria: 'پخش تلفظ انگلیسی',
    wordFieldLabel: 'کلمه (انگلیسی)',
    wordPlaceholder: 'مثلاً ephemeral',
    dictionarySearch: 'دیکشنری',
    meaningFieldLabel: 'معنی',
    meaningPlaceholder: 'مثلاً درخشان، نورانی (چند معنی را با , یا / جدا کن)',
    categoryFieldLabel: 'دسته',
    addCard: 'افزودن کارت',
    addStudioTitle: 'افزودن و مدیریت واژگان',
    libraryTitle: 'فهرست واژگان تو',
    searchPlaceholder: 'جستجو در کلمات و معنی‌ها...',
    searchNoResults: 'کلمه‌ای با این عبارت پیدا نشد.',
    errNeedBoth: 'کلمه و معنی رو هر دو وارد کن.',
    save: 'ذخیره',
    cancel: 'انصراف',
    editAria: 'ویرایش',
    editWordAria: 'ویرایش کلمه',
    showInLibrary: 'نمایش در کتابخانه',
    deleteAria: 'حذف',
    focusAria: 'مرور در مدار',
    removeCatAria: 'حذف دسته',
    manageCategoriesAria: 'مدیریت دسته‌ها',
    typeWordFirst: 'اول یه کلمه بنویس.',
    searching: 'در حال جستجو...',
    synonyms: 'هم‌معنی‌ها',
    clickDefToFill: 'روی هر تعریف بزن تا در فیلد معنی قرار بگیرد',
    nothingFound: 'چیزی پیدا نشد.',
    notFoundDict: 'این کلمه در دیکشنری پیدا نشد (فقط کلمات انگلیسی پشتیبانی می‌شن).',
    dictNetworkBlocked: 'اتصال به دیکشنری برقرار نشد. اتصال اینترنت را بررسی کن.',
    needUsername: 'یوزرنیم رو بنویس.',
    needBothAuth: 'یوزرنیم و پسورد رو کامل کن.',
    usernameTaken: 'این یوزرنیم قبلاً گرفته شده.',
    wrongCredentials: 'یوزرنیم یا پسورد اشتباهه.',
    invalidUsername: 'یوزرنیم فقط می‌تونه حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشه (حداقل 3 کاراکتر).',
    passwordTooShort: 'پسورد باید حداقل 8 کاراکتر باشه.',
    tooManyRequests: 'تلاش‌های ناموفق زیاد بوده؛ کمی صبر کن و دوباره امتحان کن.',
    blurPasswordAria: 'تار کردن حرف‌به‌حرف رمز عبور',
    revealPasswordAria: 'نمایش حرف‌به‌حرف رمز عبور',
    networkError: 'اتصال به سرور برقرار نشد. اتصال اینترنت را بررسی کن.',
    unknownAuthError: (code) => `مشکلی پیش اومد (${code}).`,
    exportPdf: 'خروجی PDF از همه‌ی کلمات',
    generatingPdf: 'در حال ساخت PDF...',
    generatingPdfProgress: (cur, total) => `در حال ساخت PDF... ${cur}/${total}`,
    printTitle: 'کارت‌های واژگان',
    printSub: (n) => `${n} کلمه`,
    bulkToggle: 'افزودن گروهی کلمات',
    bulkFormatHint: 'هر خط یک کلمه: کلمه - معنی ۱، معنی ۲ (چند معنی را با «،» یا «,» یا «;» یا «/» جدا کن). می‌توانی از «:» یا «|» هم استفاده کنی.',
    bulkConfirm: 'افزودن همه',
    bulkEmptyError: 'حداقل یه خط بنویس.',
    bulkAddedCount: (n) => `${n} کلمه اضافه شد.`,
    bulkSkippedCount: (n) => ` ${n} خط قابل تشخیص نبود و رد شد.`,
    bulkFailed: 'مشکلی پیش اومد، دوباره امتحان کن.',
    markReviewedLabel: (n, total) => `بلدمش (${n} از ${total})`,
    masteredTitle: 'کلمات یادگرفته‌شده',
    masteredEmpty: 'هنوز کلمه‌ای به تسلط کامل نرسیده است.',
    unmasterAria: 'برگردون به مرور',
    autoCategorizeBtn: 'دسته‌بندی خودکار کلمات بدون دسته',
    autoCategorizeProgress: (done, total) => `در حال دسته‌بندی... ${done} از ${total}`,
    autoCategorizeDone: (n) => `${n} کلمه دسته‌بندی شد.`,
    autoCategorizeNone: 'همه‌ی کلمات از قبل دسته دارن.',
    catNoun: 'اسم',
    catVerb: 'فعل',
    catAdjective: 'صفت',
    catAdverb: 'قید',
    catIdiom: 'اصطلاح و عبارت',
    catMisc: 'متفرقه',
    deckCompleted: 'یک دور کامل مرور شد!',
    startTodaysReview: (n) => `شروع مرور امروز (${n} کلمه)`,
    reviewDeckBtn: 'مرور واژگان',
    allCaughtUp: 'همه‌ی مرورهای امروز انجام شد!',
    categorySelectLabel: 'دسته‌بندی کارت',
    moreDetails: 'جزئیات بیشتر (تلفظ، مثال، هم‌معنی، یادداشت)',
    hideDetails: 'بستن جزئیات بیشتر',
    phoneticLabel: 'تلفظ (فونتیک)',
    phoneticPlaceholder: 'مثلاً /ɪˈfɛm.ər.əl/',
    partOfSpeechLabel: 'نقش دستوری',
    partOfSpeechPlaceholder: 'مثلاً noun, verb, adjective',
    exampleLabel: 'جمله مثال',
    examplePlaceholder: 'مثلاً Beauty is ephemeral in this shifting light.',
    synonymsInputPlaceholder: 'هم‌معنی بنویس و Enter بزن...',
    antonymsLabel: 'متضادها',
    antonymsInputPlaceholder: 'متضاد بنویس و Enter بزن...',
    notesLabel: 'یادداشت شخصی',
    notesPlaceholder: 'نکته، ریشه یا تصویر ذهنی...',
    addTagBtn: 'افزودن',
    duplicateFound: (cat) => `این واژه از قبل در «${cat}» وجود دارد`,
    viewEditDuplicate: 'مشاهده / ویرایش',
    examplesHeader: 'جملات مثال',
    clickExampleToFill: 'روی هر مثال بزن تا به کارت اضافه شود',
    clickSynAntToToggle: 'روی کلمه‌ها بزن تا انتخاب شوند، یا با + سریع کارت بساز',
    selectTopSyns: 'انتخاب 6 مورد اول',
    applySelectedToCard: 'اعمال انتخاب‌ها روی کارت',
    appliedToCardCount: (n) => `${n} مورد به کارت اضافه شد`,
    quickAddMeaningPlaceholder: 'معنی کوتاه برای کارت جدید...',
    quickAddSave: 'ثبت',
    quickAddWordAria: (w) => `افزودن «${w}» به عنوان کارت جدید`,
    autoEnrichBtn: 'تکمیل خودکار با دیکشنری',
    autoEnriching: 'در حال دریافت...',
    autoEnrichedDone: 'جزئیات کارت از دیکشنری تکمیل شد.',
    autoEnrichFailed: 'اطلاعات بیشتری در دیکشنری پیدا نشد.',
    enrichRowAria: 'تکمیل جزئیات با دیکشنری',
    editCardTitle: 'ویرایش کارت',
    filterCategoryAll: 'همه دسته‌ها',
    statusAll: 'همه وضعیت‌ها',
    statusDue: 'نیازمند مرور',
    statusLearning: 'در حال یادگیری',
    statusMastered: 'یادگرفته‌شده',
    statusHardest: 'دشوارترین‌ها',
    statusMissing: 'ناقص (بدون مثال/هم‌معنی)',
    sortNewest: 'جدیدترین',
    sortAZ: 'الفبایی (A–Z)',
    sortLeastReviewed: 'کمترین مرور',
    sortMostMissed: 'بیشترین فراموشی',
    backupJson: 'پشتیبان JSON',
    exportCsv: 'خروجی CSV',
    masteredBadge: 'تسلط کامل',
    dueNowBadge: 'نوبت مرور',
    lapsesCount: (n) => `${n} فراموشی`,
    queueDueToday: 'مرور امروز',
    queueHardest: 'کلمات دشوار',
    queueBrowseAll: 'همه کارت‌ها',
    dailyGoalLabel: 'هدف جلسه',
    sessionProgressLabel: (done, goal) => `${done} / ${goal}`,
    continueStudying: 'ادامه مرور',
    dueCompleteTitle: 'آفرین! مرور این جلسه کامل شد',
    dueCompleteSub: 'می‌تونی کارت‌های باقی‌مانده رو ادامه بدی یا به حالت «همه کارت‌ها» بری.',
    statDueToday: 'نوبت امروز',
    statCompletedToday: 'مرور امروز',
    statStreak: 'زنجیره',
    statHardest: 'دشوار',
    streakDays: (n) => `${n} روز`,
    modeFlashcard: 'فلش‌کارت (EN → FA)',
    modeReverse: 'معکوس (FA → EN)',
    modeQuiz: 'تایپ و آزمون',
    subModeTyping: 'تایپ کلمه',
    subModeChoices: 'آزمون 4 گزینه‌ای',
    againBtn: 'دوباره / فراموش کردم',
    gotItLabel: (n, total) => `بلدمش (${n}/${total})`,
    hintBtn: 'راهنمایی',
    checkBtn: 'بررسی',
    typeWordPlaceholder: 'کلمه انگلیسی را تایپ کن...',
    correctFeedback: 'آفرین! دقیق بود',
    incorrectFeedback: (w) => `پاسخ درست: ${w}`,
    chooseMeaningPrompt: 'معنی درست این واژه را انتخاب کن:',
    accentUS: 'US',
    accentUK: 'UK',
    speedNormal: '1.0x',
    speedSlow: '0.75x',
    autoPronounce: 'تلفظ خودکار',
    audioSettingsAria: 'تنظیمات صدا و تلفظ',
    voiceGenderFemale: 'صدای زن',
    voiceGenderMale: 'صدای مرد',
    voiceGenderLabel: 'گوینده',
    audioAccentLabel: 'لهجه',
    audioSpeedLabel: 'سرعت',
    bulkAddShort: 'افزودن گروهی',
    smartToolsBtn: 'ابزارهای هوشمند',
    exportBtn: 'خروجی',
    exportFiltersToggle: 'فیلترها',
    exportFiltersAllSummary: 'همه دسته‌ها · همه سطوح',
    exportFiltersActiveCount: (n) => `${n} فیلتر فعال`,
    reorderCategoriesAria: 'مرتب‌سازی دسته‌ها',
    reorderCategoriesTitle: 'مرتب‌سازی دسته‌ها',
    reorderCategoriesHint: 'با کشیدن یا دکمه‌های بالا و پایین ترتیب را عوض کنید.',
    reorderCategoriesEmpty: 'هنوز دسته‌ای ساخته نشده است.',
    moveUpAria: 'انتقال به بالا',
    moveDownAria: 'انتقال به پایین',
    resetAZBtn: 'بازنشانی A–Z',
    doneBtn: 'تایید',
    catSortCustom: 'ترتیب دلخواه',
    swipeGotItHint: 'بلدمش ✓',
    swipeAgainHint: 'دوباره ↺',
    reviewShortcutsHint: 'Space: برگرداندن · 1: دوباره · 2 / Enter: بلدمش · ←/→: جابجایی · P: تلفظ',
    swipeMobileHint: 'بزن تا برگردد · بکش به راست: بلدمش · بکش به چپ: دوباره',
    showMoreRemaining: (n) => `نمایش بیشتر (${n} مورد باقی‌مانده)`,
    showAllBtn: 'نمایش همه',
    bulkEnrichBtn: (n) => `تکمیل خودکار همه ناقص‌ها (${n})`,
    bulkEnrichProgress: (done, total) => `در حال تکمیل ${done} / ${total}`,
    bulkEnrichCounts: (enriched, skipped) => `${enriched} تکمیل شد · ${skipped} رد شد`,
    bulkEnrichPause: 'توقف موقت',
    bulkEnrichRateLimitWait: (secs) => `محدودیت نرخ دیکشنری؛ ${secs} ثانیه صبر...`,
    bulkEnrichRateLimitedPaused: 'به دلیل محدودیت دیکشنری متوقف شد. بعداً دوباره ادامه بده.',
    bulkEnrichOfflineNotice: 'برای تکمیل خودکار با دیکشنری باید آنلاین باشی.',
    bulkEnrichSummary: (enriched, skipped) => `پایان: ${enriched} کارت تکمیل شد، ${skipped} کارت بدون اطلاعات بیشتر.`,
    bulkEnrichRetrySkipped: (n) => `تلاش مجدد برای ردشده‌ها (${n})`,
    bulkEnrichAllDone: 'همه‌ی کارت‌ها اطلاعات کامل دارند.',
    newPerDayLabel: 'جدید در روز',
    newTodayLabel: (done, goal) => `جدید امروز: ${done} / ${goal}`,
    extraNewBadge: (n) => `+${n} اضافه`,
    backlogSummary: (scheduled, backlog) => `نوبت‌دار: ${scheduled} · ${backlog} در صف انتظار`,
    learnMoreNewBtn: (n) => `${n} کلمه جدید دیگر یاد بگیر`,
    alreadyKnowBtn: 'از قبل بلدمش',
    progressChartTitle: 'روند یادگیری',
    progressToggleLabel: 'نمودار پیشرفت',
    range7Days: '7 روز',
    range30Days: '30 روز',
    legendScheduled: 'مرور نوبت‌دار',
    legendNew: 'کلمه جدید',
    legendExtra: 'اضافه بر هدف',
    goalLineLabel: (n) => `هدف: ${n}`,
    kpiTotalReviewed: 'کل مرورها',
    kpiNewWords: 'کلمات جدید',
    kpiActiveDays: 'روزهای فعال',
    kpiDailyAvg: 'میانگین روزانه',
    noActivityDay: 'بدون فعالیت ثبت‌شده',
    masteredShortLabel: 'تسلط',
    categoriesToggleLabel: 'دسته‌ها',
    categoriesCountBadge: (n) => `${n}`,
    startTodaysReviewSmart: (due, newCount) => {
      if (due > 0 && newCount > 0) return `شروع مرور امروز (${due} نوبت‌دار · ${newCount} جدید)`;
      if (due > 0) return `شروع مرور امروز (${due} نوبت‌دار)`;
      if (newCount > 0) return `شروع مرور امروز (${newCount} جدید)`;
      return 'مرور واژگان';
    },
    modeFlashcardShort: 'فلش‌کارت',
    modeFlashcardDir: 'EN → FA',
    modeReverseShort: 'معکوس',
    modeReverseDir: 'FA → EN',
    activeFilterHint: (name) => `فیلتر فعال: ${name}`,
    collapseCategoriesAria: 'بستن دسته‌ها',
    usernameOrEmailLabel: 'یوزرنیم یا ایمیل',
    usernameOrEmailPlaceholder: 'username یا email',
    forgotCredentialsLink: 'یوزرنیم یا رمزتان را فراموش کردید؟',
    recoveryModalTitle: 'بازیابی حساب کاربری',
    recoveryModalSub: 'با کلید بازیابی، بدون نیاز به ایمیل یا پیامک دوباره وارد شوید.',
    recoveryTabReset: 'بازنشانی رمز عبور',
    recoveryTabFindUser: 'یافتن یوزرنیم',
    recoveryKeyLabel: 'کلید بازیابی',
    recoveryKeyPlaceholder: 'CV-XXXX-XXXX-XXXX-XXXX',
    optionalIdentifierLabel: 'یوزرنیم یا ایمیل (اختیاری)',
    optionalIdentifierPlaceholder: 'برای بررسی بیشتر',
    newPasswordLabel: 'رمز عبور جدید (حداقل 8 کاراکتر)',
    currentPasswordLabel: 'رمز عبور فعلی',
    confirmPasswordLabel: 'تکرار رمز عبور جدید',
    resetPasswordButton: 'بازنشانی رمز عبور',
    findUsernameButton: 'پیدا کردن یوزرنیم',
    foundUsernameTitle: 'یوزرنیم حساب شما',
    fillUsernameAndLogin: 'درج یوزرنیم و ورود',
    alsoResetPassword: 'بازنشانی رمز عبور',
    findUserEmailHint: (masked) => `ایمیل متصل: ${masked}`,
    resetSuccessTitle: 'رمز عبور تغییر کرد',
    resetSuccessSub: 'کلید بازیابی قبلی باطل شد. کلید جدید زیر را همین حالا ذخیره کنید.',
    loginNowButton: 'ورود به حساب',
    copyKey: 'کپی کلید',
    keyCopied: 'کپی شد',
    downloadBackupTxt: 'دانلود بکاپ (.txt)',
    signupKeyTitle: 'کلید بازیابی شما آماده است',
    signupKeySub: 'اگر روزی یوزرنیم یا رمز عبور خود را فراموش کنید، تنها راه بازیابی رایگان شما همین کلید است.',
    signupKeyWarning: 'این کلید فقط یک‌بار نمایش داده می‌شود و در سرور به صورت متن ساده ذخیره نمی‌شود.',
    optionalLinkEmailLabel: 'اتصال ایمیل برای ورود آسان (اختیاری)',
    optionalLinkEmailPlaceholder: 'you@example.com',
    linkEmailNowButton: 'ذخیره ایمیل',
    emailLinkedConfirm: 'ایمیل با موفقیت متصل شد.',
    savedKeyEnterApp: 'ذخیره کردم — ورود به Cardora',
    securitySettingsTitle: 'امنیت حساب کاربری',
    securitySettingsSub: 'مدیریت کلید بازیابی، ایمیل ورود و رمز عبور.',
    securitySettingsAria: 'تنظیمات امنیت حساب',
    securityStatusProtected: 'محافظت‌شده',
    securityStatusMissing: 'تنظیم نشده',
    securityTabKey: 'کلید بازیابی',
    securityTabEmail: 'ایمیل ورود (اختیاری)',
    securityTabPassword: 'تغییر رمز',
    generateKeyButton: 'ساخت کلید بازیابی',
    regenerateKeyButton: 'تولید کلید جدید',
    recoveryKeyHint: 'با این کلید می‌توانید بدون نیاز به ایمیل، یوزرنیم خود را ببینید یا رمزتان را عوض کنید.',
    recoveryKeyRegenWarning: 'تولید کلید جدید، کلید قبلی را بلافاصله باطل می‌کند.',
    recoveryKeyShownOnce: 'این کلید فقط همین یک‌بار نمایش داده می‌شود. آن را کپی یا دانلود کنید.',
    emailLinkedLabel: 'ایمیل متصل',
    emailNotLinkedLabel: 'ایمیلی متصل نیست',
    accountEmailHint: 'از ایمیل فقط می‌توانید به جای یوزرنیم هنگام ورود استفاده کنید (ایمیلی ارسال نمی‌شود).',
    saveEmailButton: 'ذخیره ایمیل',
    removeEmailButton: 'حذف ایمیل',
    emailSavedMsg: 'ایمیل حساب ذخیره شد.',
    emailRemovedMsg: 'ایمیل از حساب حذف شد.',
    changePasswordButton: 'به‌روزرسانی رمز عبور',
    passwordChangedMsg: 'رمز عبور تغییر کرد و سایر دستگاه‌ها خارج شدند.',
    invalidEmailErr: 'فرمت ایمیل معتبر نیست.',
    emailAlreadyTakenErr: 'این ایمیل قبلا برای حساب دیگری ثبت شده است.',
    invalidRecoveryKeyErr: 'کلید بازیابی یا مشخصات حساب نامعتبر است.',
    wrongCurrentPasswordErr: 'رمز عبور فعلی اشتباه است.',
    weakNewPasswordErr: 'رمز عبور جدید باید بین 8 تا 128 کاراکتر باشد.',
    passwordMismatchErr: 'تکرار رمز عبور مطابقت ندارد.',
    tooManyAttemptsErr: 'تعداد تلاش‌ها زیاد است. لطفا چند دقیقه بعد دوباره امتحان کنید.',
    genericRecoveryErr: 'عملیات انجام نشد. لطفا دوباره تلاش کنید.',
    // Upgraded Bulk Add (FA with English digits 0-9)
    bulkDefaultCategoryLabel: 'دسته پیش‌فرض',
    bulkNewCatBtn: 'جدید',
    bulkNewCatPlaceholder: 'نام دسته جدید...',
    bulkFormatGuideToggle: 'راهنمای فرمت',
    bulkFormatGuidePipeLabel: 'ستونی با | یا Tab:',
    bulkFormatGuideTaggedLabel: 'برچسب‌دار:',
    bulkFormatGuideEnrichLabel: 'تکمیل کلمه موجود بدون تکرار معنی:',
    bulkPasteSample: 'درج نمونه',
    bulkMergeToggleLabel: 'به‌روزرسانی کلمات موجود (ادغام هم‌معنی، متضاد و دسته)',
    bulkMergeToggleHint: 'کلمات هم‌نام بدون حذف اطلاعات قبلی تکمیل می‌شوند.',
    bulkPreviewTitle: 'پیش‌نمایش زنده',
    bulkPreviewNew: (n) => `${n} جدید`,
    bulkPreviewUpdates: (n) => `${n} به‌روزرسانی`,
    bulkPreviewMeanings: (n) => `${n} معنی`,
    bulkPreviewSyns: (n) => `${n} هم‌معنی`,
    bulkPreviewAnts: (n) => `${n} متضاد`,
    bulkPreviewCats: (n) => `${n} دسته`,
    bulkPreviewSkipped: (n) => `${n} رد شده`,
    bulkPreviewMore: (n) => `و ${n} مورد دیگر...`,
    bulkBadgeNew: 'جدید',
    bulkBadgeUpdate: 'به‌روزرسانی',
    bulkResultSummary: (added, updated, skipped) => {
      const parts: string[] = [];
      if (added > 0) parts.push(`${added} کلمه اضافه شد`);
      if (updated > 0) parts.push(`${updated} کلمه به‌روزرسانی شد`);
      if (skipped > 0) parts.push(`${skipped} خط رد شد`);
      return parts.join(' · ') || 'تغییری اعمال نشد.';
    },
    bulkNoChangesNotice: 'همه موارد مطابق با اطلاعات فعلی هستند و تغییری لازم نبود.',
    // Progress By Category & Word Levels (FA with English digits 0-9)
    progressTabDaily: 'فعالیت روزانه',
    progressTabCategory: 'بر اساس دسته',
    progressTabLevels: 'سطح تسلط',
    catInsightsTracked: 'تعداد دسته‌ها',
    catInsightsStrongest: 'قوی‌ترین دسته',
    catInsightsNeedsFocus: 'نیازمند تمرکز',
    catSortLabel: 'مرتب‌سازی',
    catSortMostWords: 'بیشترین کلمه',
    catSortLowestMastery: 'کمترین تسلط',
    catSortHighestMastery: 'بیشترین تسلط',
    catSortMostDue: 'بیشترین نوبت مرور',
    catWordsCount: (n) => `${n} کلمه`,
    catLegendMastered: 'تسلط کامل',
    catLegendLearning: 'در حال یادگیری',
    catLegendNew: 'جدید',
    catStatDue: (n) => `${n} نوبت مرور`,
    catStatHard: (n) => `${n} دشوار`,
    catActionLevels: 'سطح‌ها',
    catActionStudy: 'مرور',
    catEmptyTitle: 'هنوز دسته‌ای برای نمایش نیست',
    catEmptySub: 'با افزودن کلمه یا ساخت دسته‌بندی، پیشرفت هر دسته این‌جا نمایش داده می‌شود.',
    levelFilterLabel: 'فیلتر دسته',
    levelFilterAll: 'همه دسته‌ها',
    levelStageNew: 'جدید (شروع‌نشده)',
    levelStageLearning: 'در حال یادگیری (مرحله 1–2)',
    levelStageFamiliar: 'آشنا (مرحله 3)',
    levelStageStrong: 'مسلط و قوی (مرحله 4)',
    levelStageMastered: 'تسلط کامل (مرحله 5)',
    levelStageHardest: 'کلمات دشوار / فراموش‌شده',
    levelStageHardestHint: 'کارت‌های یادگرفته‌نشده با حداقل 1 فراموشی',
    levelEmptySub: 'در این دسته هنوز کارتی وجود ندارد.',
    levelStudySelected: 'مرور این دسته',
    levelSummaryMastery: (mastered, total, pct) => `${mastered} از ${total} مسلط (${pct}%)`,
    // Smart Auto-Enrich (FA with English digits 0-9)
    bulkEnrichIncludeDone: 'شامل کلمات تکمیل‌شده قبلی',
    bulkEnrichSummaryCounts: (targets, skipped) =>
      `${targets} کلمه نیازمند تکمیل · ${skipped} رد شده`,
    // Unified Export Filter Panel (FA)
    exportPanelToggle: 'فیلتر خروجی (PDF / CSV / JSON)',
    exportPanelTitle: 'خروجی و فیلتر واژگان',
    exportCategoriesLabel: 'دسته‌بندی‌ها',
    exportAllCategories: 'همه دسته‌ها',
    exportUncategorized: 'بدون دسته',
    exportLevelsLabel: 'سطح یادگیری',
    exportAllLevels: 'همه سطوح',
    exportLevelNew: 'جدید / مرورنشده',
    exportLevelLearning: 'در حال یادگیری',
    exportLevelFamiliar: 'آشنا / قوی',
    exportLevelMastered: 'تسلط کامل',
    exportLevelHard: 'دشوار / فراموش‌شده',
    exportMatchedCount: (n) => `${n} کلمه انتخاب‌شده برای خروجی`,
    exportNoMatch: 'هیچ کلمه‌ای با این فیلترها مطابقت ندارد.',
    // Mind Stream Mastered Sky (FA)
    skyMasteredCount: (n) => `${n} ستاره تسلط`,
    skyNextWave: 'موج بعدی',
    // Daily Memory Trail (FA with English digits 0-9)
    trailTitle: 'مسیر حافظه روزانه',
    trailToday: 'امروز',
    trailYesterday: 'دیروز',
    trailPrevDayAria: 'روز قبل',
    trailNextDayAria: 'روز بعد',
    trailFilterAll: 'همه',
    trailFilterNew: 'جدید',
    trailFilterReviewed: 'مرورشده',
    trailFilterMastered: 'مسلط',
    trailFilterHard: 'دشوار',
    trailWordCount: (n) => `${n} کلمه`,
    trailEmptyTitle: 'در این روز کلمه‌ای ثبت نشده است',
    trailEmptySub: 'روی یکی از ستون‌های فعال کلیک کنید یا مرور امروز را شروع کنید.',
    trailEmptyNoWordsTracked: (count) =>
      `در این روز ${count} مرور انجام شده اما فهرست کلمات قبل از فعال‌سازی این قابلیت ذخیره نشده است.`,
    trailQuickReviewBtn: (n) => `مرور سریع این ${n} کلمه`,
    trailExitDayReview: 'خروج از مرور روز',
    trailDayReviewBadge: (dateLabel, count) => `مرور ${dateLabel} · ${count} کلمه`,
    trailStatusNew: 'جدید',
    trailStatusReviewed: 'مرورشده',
    trailStatusMastered: 'مسلط',
    trailStatusHard: 'دشوار',
    trailShowLess: 'بستن جزئیات',
    trailShowMore: 'مشاهده جزئیات',
    aiPackBtn: 'پکیج مطالعه AI',
    aiPackTitle: 'پکیج مطالعه هوشمند AI',
    aiPackSubtitle: 'یک قالب انتخاب کنید و در ChatGPT، Gemini یا Claude استفاده کنید',
    aiPackTplStory: 'داستان کوتاه',
    aiPackTplGame: 'بازی متنی',
    aiPackTplVisual: 'تصویرسازی / کمیک',
    aiPackTplProduction: 'مربی جمله‌سازی',
    aiPackTplDialogue: 'مکالمه طبیعی',
    aiPackCopyBtn: 'کپی پرامپت + کلمات',
    aiPackCopied: 'کپی شد!',
    aiPackDownloadMd: 'دانلود .md',
    aiPackDownloadTxt: 'دانلود .txt',
    aiPackPreviewShow: 'پیش‌نمایش پرامپت',
    aiPackPreviewHide: 'بستن پیش‌نمایش',
    listenLoopBtn: (n) => `گوش دادن (${n})`,
    listenLoopPause: 'توقف موقت',
    listenLoopResume: 'ادامه',
    listenLoopNext: 'کلمه بعدی',
    listenLoopStop: 'توقف',
    listenLoopProgress: (cur, total, word) => `${cur} / ${total} · ${word}`,
    listenLoopRecallHint: 'مکث برای یادآوری...',
    collocationsBtn: '+ هم‌آیی‌ها',
    collocationsLoading: 'در حال جستجو...',
    collocationsAdded: 'اضافه شد',
    collocationsNone: 'هم‌آیی یافت نشد',
    collocationsOffline: 'برای دریافت هم‌آیی به اینترنت متصل شوید',
    collocationsError: 'خطا در دریافت هم‌آیی‌ها',
    youglishTooltip: 'شنیدن در ویدیوهای واقعی (YouGlish)',
    youglishShort: 'YouGlish',
    clozeHideAria: 'مخفی کردن کلمه در مثال',
    clozeShowAria: 'نمایش کلمه در مثال',
    clozeBlankTitle: 'برای نمایش کلمه لمس کنید',
    mnemonicLabel: 'کد یادآور شخصی (اختیاری)',
    mnemonicPlaceholder: 'سرنخ شخصی، هم‌آوایی یا تصویر ذهنی...',
    mnemonicBadge: 'کد یادآور',
  },
  en: {
    brandName: 'Cardora',
    navOrbit: 'Mind Stream',
    navStudy: 'Review',
    navAdd: 'Add Words',
    navLibrary: 'Library',
    heroTitleStart: 'Keep WORDS in here and in your ',
    heroTitleItalic: 'mind',
    heroTitleEnd: '.',
    heroSubtitle: 'Each golden particle rising from the mind is a real word from your deck — click any spark to open it as a stationary card.',
    authHeroSubtitle: 'Sign in or create an account to save your personal vocabulary and watch every word illuminate your mind stream.',
    appTitle: 'Cardora',
    authSub: 'Log in or create an account to save your cards',
    login: 'Log in',
    signup: 'Sign up',
    usernameLabel: 'Username',
    passwordLabel: 'Password',
    continueBtn: 'Continue',
    editUsername: 'Edit username',
    securityNote: 'Your account and cards are saved securely per user.',
    createAccount: 'Create account',
    hello: 'Hi, ',
    logout: 'Log out',
    genderLabel: 'Portrait',
    genderFemale: 'Woman',
    genderMale: 'Man',
    orbitPause: 'Pause stream',
    orbitResume: 'Resume stream',
    orbitClickHint: 'Click any golden particle to expand it into a stationary card',
    orbitEmptyTitle: 'Your mind stream awaits its first word',
    orbitEmptySub: 'Add a word below to release a luminous golden particle from your mind.',
    orbitSampleLabel: 'Preview',
    stageLegendLabel: '5 review stages:',
    stageLabel: (n) => `Stage ${n + 1}`,
    tapToFlipCard: 'Click card to flip',
    openInDeck: 'Open in deck',
    closeCard: 'Close',
    addStarterPack: 'Add 6 starter words to try it',
    addingStarterPack: 'Adding words...',
    cardsCount: (n) => `${n} card${n === 1 ? '' : 's'}`,
    activeLabel: 'active',
    masteredLabel: 'mastered',
    createYourCards: 'Create your own cards',
    categoriesLabel: 'Categories',
    all: 'All',
    noCategory: 'Uncategorized',
    newCategoryPlaceholder: 'New category name',
    addingToAll: 'New cards will be uncategorized',
    addingToCategory: (name) => `New cards will be added to "${name}"`,
    wordLabel: 'Word',
    meaningLabel: 'Meaning',
    hintFlip: 'Click the card or press Space to reveal the meaning',
    hintShortcuts: 'Space: Flip · ←/→: Navigate · P: Pronounce',
    hintEmptyCategory: 'No cards in this category',
    hintNoCards: 'No cards yet — add one below',
    prevBtn: 'Prev',
    shuffleBtn: 'Shuffle',
    nextBtn: 'Next',
    pronounceAria: 'Listen to English pronunciation',
    wordFieldLabel: 'Word (English)',
    wordPlaceholder: 'e.g. ephemeral',
    dictionarySearch: 'Dictionary',
    meaningFieldLabel: 'Meaning',
    meaningPlaceholder: 'e.g. glowing, radiant (separate multiple with , or /)',
    categoryFieldLabel: 'Category',
    addCard: 'Add card',
    addStudioTitle: 'Add & Organize',
    libraryTitle: 'Your Vocabulary Library',
    searchPlaceholder: 'Search words and meanings...',
    searchNoResults: 'No matching words found.',
    errNeedBoth: 'Enter both a word and a meaning.',
    save: 'Save',
    cancel: 'Cancel',
    editAria: 'Edit',
    editWordAria: 'Edit word',
    showInLibrary: 'Show in Library',
    deleteAria: 'Delete',
    focusAria: 'Focus in orbit',
    removeCatAria: 'Remove category',
    manageCategoriesAria: 'Manage categories',
    typeWordFirst: 'Type a word first.',
    searching: 'Searching...',
    synonyms: 'Synonyms',
    clickDefToFill: 'Click any definition to fill the meaning field',
    nothingFound: 'Nothing found.',
    notFoundDict: "This word wasn't found in the dictionary (English words only).",
    dictNetworkBlocked: "Couldn't reach the dictionary. Please check your internet connection.",
    needUsername: 'Enter a username.',
    needBothAuth: 'Fill in both username and password.',
    usernameTaken: 'This username is already taken.',
    wrongCredentials: 'Wrong username or password.',
    invalidUsername: 'Username can only contain English letters, numbers, dots, dashes or underscores (min 3 characters).',
    passwordTooShort: 'Password must be at least 8 characters.',
    tooManyRequests: 'Too many failed attempts. Please wait a moment and try again.',
    blurPasswordAria: 'Blur password character by character',
    revealPasswordAria: 'Reveal password character by character',
    networkError: "Couldn't reach the server. Please check your internet connection.",
    unknownAuthError: (code) => `Something went wrong (${code}).`,
    exportPdf: 'Export all words as PDF',
    generatingPdf: 'Generating PDF...',
    generatingPdfProgress: (cur, total) => `Generating PDF... ${cur}/${total}`,
    printTitle: 'Vocabulary Cards',
    printSub: (n) => `${n} word${n === 1 ? '' : 's'}`,
    bulkToggle: 'Bulk add words',
    bulkFormatHint: 'One word per line: word - meaning 1, meaning 2 (separate multiple meanings with , ، ; or /). You can also use ":" or "|".',
    bulkConfirm: 'Add all',
    bulkEmptyError: 'Write at least one line.',
    bulkAddedCount: (n) => `${n} word${n === 1 ? '' : 's'} added.`,
    bulkSkippedCount: (n) => ` ${n} line${n === 1 ? '' : 's'} couldn't be read and ${n === 1 ? 'was' : 'were'} skipped.`,
    bulkFailed: 'Something went wrong, try again.',
    markReviewedLabel: (n, total) => `Got it (${n}/${total})`,
    masteredTitle: 'Mastered Words',
    masteredEmpty: 'No mastered words yet.',
    unmasterAria: 'Send back to review',
    autoCategorizeBtn: 'Auto-categorize uncategorized words',
    autoCategorizeProgress: (done, total) => `Categorizing... ${done}/${total}`,
    autoCategorizeDone: (n) => `${n} word${n === 1 ? '' : 's'} categorized.`,
    autoCategorizeNone: 'Every word already has a category.',
    catNoun: 'Nouns',
    catVerb: 'Verbs',
    catAdjective: 'Adjectives',
    catAdverb: 'Adverbs',
    catIdiom: 'Idioms & Phrases',
    catMisc: 'Misc',
    deckCompleted: 'Full deck reviewed!',
    startTodaysReview: (n) => `Start Today's Review (${n} due)`,
    reviewDeckBtn: 'Review Deck',
    allCaughtUp: 'All caught up for today',
    categorySelectLabel: 'Category',
    moreDetails: 'More details (phonetic, example, synonyms, notes)',
    hideDetails: 'Hide extra details',
    phoneticLabel: 'Phonetic',
    phoneticPlaceholder: 'e.g. /ɪˈfɛm.ər.əl/',
    partOfSpeechLabel: 'Part of speech',
    partOfSpeechPlaceholder: 'e.g. noun, verb, adjective',
    exampleLabel: 'Example sentence',
    examplePlaceholder: 'e.g. Beauty is ephemeral in this shifting light.',
    synonymsInputPlaceholder: 'Type synonym & press Enter...',
    antonymsLabel: 'Antonyms',
    antonymsInputPlaceholder: 'Type antonym & press Enter...',
    notesLabel: 'Personal notes',
    notesPlaceholder: 'Memory hook, root, or personal note...',
    addTagBtn: 'Add',
    duplicateFound: (cat) => `Already in ${cat}`,
    viewEditDuplicate: 'View / Edit',
    examplesHeader: 'Examples',
    clickExampleToFill: 'Click any example to fill the example field',
    clickSynAntToToggle: 'Click chips to select for this card, or + to quick-add',
    selectTopSyns: 'Select Top 6',
    applySelectedToCard: 'Apply Selected',
    appliedToCardCount: (n) => `Applied ${n} items to card`,
    quickAddMeaningPlaceholder: 'Short meaning for new card...',
    quickAddSave: 'Add',
    quickAddWordAria: (w) => `Quick-add "${w}" as a new card`,
    autoEnrichBtn: 'Auto-enrich with Dictionary',
    autoEnriching: 'Enriching...',
    autoEnrichedDone: 'Card enriched from Dictionary.',
    autoEnrichFailed: 'No extra dictionary details found.',
    enrichRowAria: 'Auto-enrich with Dictionary',
    editCardTitle: 'Edit Card',
    filterCategoryAll: 'All categories',
    statusAll: 'All statuses',
    statusDue: 'Due',
    statusLearning: 'Learning',
    statusMastered: 'Mastered',
    statusHardest: 'Hardest',
    statusMissing: 'Missing Details',
    sortNewest: 'Newest',
    sortAZ: 'A–Z',
    sortLeastReviewed: 'Least Reviewed',
    sortMostMissed: 'Most Missed',
    backupJson: 'Backup JSON',
    exportCsv: 'Export CSV',
    masteredBadge: 'Mastered',
    dueNowBadge: 'Due',
    lapsesCount: (n) => `${n} missed`,
    queueDueToday: 'Due Today',
    queueHardest: 'Hardest Words',
    queueBrowseAll: 'Browse All',
    dailyGoalLabel: 'Session goal',
    sessionProgressLabel: (done, goal) => `${done} / ${goal}`,
    continueStudying: 'Continue Studying',
    dueCompleteTitle: 'Session goal complete!',
    dueCompleteSub: 'Continue with more cards or switch to Browse All anytime.',
    statDueToday: 'Due Today',
    statCompletedToday: 'Done Today',
    statStreak: 'Streak',
    statHardest: 'Hardest',
    streakDays: (n) => `${n}d`,
    modeFlashcard: 'Flashcard (EN → FA)',
    modeReverse: 'Reverse (FA → EN)',
    modeQuiz: 'Typing / Quiz',
    subModeTyping: 'Type Word',
    subModeChoices: 'Quick Quiz',
    againBtn: 'Again / Forgot',
    gotItLabel: (n, total) => `Got it (${n}/${total})`,
    hintBtn: 'Hint',
    checkBtn: 'Check',
    typeWordPlaceholder: 'Type the English word...',
    correctFeedback: 'Spot on!',
    incorrectFeedback: (w) => `Correct answer: ${w}`,
    chooseMeaningPrompt: 'Choose the matching meaning:',
    accentUS: 'US',
    accentUK: 'UK',
    speedNormal: '1.0x',
    speedSlow: '0.75x',
    autoPronounce: 'Auto-speak',
    audioSettingsAria: 'Audio settings',
    voiceGenderFemale: 'Female voice',
    voiceGenderMale: 'Male voice',
    voiceGenderLabel: 'Voice',
    audioAccentLabel: 'Accent',
    audioSpeedLabel: 'Speed',
    bulkAddShort: 'Bulk Add',
    smartToolsBtn: 'Smart Tools',
    exportBtn: 'Export',
    exportFiltersToggle: 'Filters',
    exportFiltersAllSummary: 'All categories · All levels',
    exportFiltersActiveCount: (n) => `${n} ${n === 1 ? 'filter' : 'filters'} active`,
    reorderCategoriesAria: 'Reorder categories',
    reorderCategoriesTitle: 'Reorder Categories',
    reorderCategoriesHint: 'Drag rows or use the up/down buttons to arrange.',
    reorderCategoriesEmpty: 'No custom categories yet.',
    moveUpAria: 'Move up',
    moveDownAria: 'Move down',
    resetAZBtn: 'Reset A–Z',
    doneBtn: 'Done',
    catSortCustom: 'Custom Order',
    swipeGotItHint: 'Got it ✓',
    swipeAgainHint: 'Again ↺',
    reviewShortcutsHint: 'Space: Flip · 1: Again · 2 / Enter: Got it · ←/→: Navigate · P: Pronounce',
    swipeMobileHint: 'Tap to flip · Swipe right: Got it · Swipe left: Again',
    showMoreRemaining: (n) => `Show more (${n} remaining)`,
    showAllBtn: 'Show all',
    bulkEnrichBtn: (n) => `Auto-enrich all incomplete (${n})`,
    bulkEnrichProgress: (done, total) => `Enriching ${done} / ${total}`,
    bulkEnrichCounts: (enriched, skipped) => `${enriched} enriched · ${skipped} skipped`,
    bulkEnrichPause: 'Pause',
    bulkEnrichRateLimitWait: (secs) => `Dictionary rate limit hit; waiting ${secs}s...`,
    bulkEnrichRateLimitedPaused: 'Paused due to dictionary rate limit. Resume when ready.',
    bulkEnrichOfflineNotice: 'Go online to auto-enrich cards with the dictionary.',
    bulkEnrichSummary: (enriched, skipped) => `Done: ${enriched} cards enriched, ${skipped} had no extra details.`,
    bulkEnrichRetrySkipped: (n) => `Retry skipped (${n})`,
    bulkEnrichAllDone: 'All cards already have full details.',
    newPerDayLabel: 'New / day',
    newTodayLabel: (done, goal) => `New today: ${done} / ${goal}`,
    extraNewBadge: (n) => `+${n} extra`,
    backlogSummary: (scheduled, backlog) => `Scheduled: ${scheduled} · ${backlog} waiting`,
    learnMoreNewBtn: (n) => `Learn ${n} more new words`,
    alreadyKnowBtn: 'Already know it',
    progressChartTitle: 'Study Progress',
    progressToggleLabel: 'Progress',
    range7Days: '7 Days',
    range30Days: '30 Days',
    legendScheduled: 'Scheduled',
    legendNew: 'New',
    legendExtra: 'Extra beyond goal',
    goalLineLabel: (n) => `Goal: ${n}`,
    kpiTotalReviewed: 'Total Reviewed',
    kpiNewWords: 'New Words',
    kpiActiveDays: 'Active Days',
    kpiDailyAvg: 'Daily Avg',
    noActivityDay: 'No study activity logged',
    masteredShortLabel: 'Mastered',
    categoriesToggleLabel: 'Categories',
    categoriesCountBadge: (n) => `${n}`,
    startTodaysReviewSmart: (due, newCount) => {
      if (due > 0 && newCount > 0) return `Start Today's Review (${due} due · ${newCount} new)`;
      if (due > 0) return `Start Today's Review (${due} due)`;
      if (newCount > 0) return `Start Today's Review (${newCount} new)`;
      return 'Review Deck';
    },
    modeFlashcardShort: 'Flashcard',
    modeFlashcardDir: 'EN → FA',
    modeReverseShort: 'Reverse',
    modeReverseDir: 'FA → EN',
    activeFilterHint: (name) => `Filter: ${name}`,
    collapseCategoriesAria: 'Collapse categories',
    usernameOrEmailLabel: 'Username or Email',
    usernameOrEmailPlaceholder: 'username or email',
    forgotCredentialsLink: 'Forgot username or password?',
    recoveryModalTitle: 'Account Recovery',
    recoveryModalSub: 'Regain access instantly using your Recovery Key — no email required.',
    recoveryTabReset: 'Reset Password',
    recoveryTabFindUser: 'Find Username',
    recoveryKeyLabel: 'Recovery Key',
    recoveryKeyPlaceholder: 'CV-XXXX-XXXX-XXXX-XXXX',
    optionalIdentifierLabel: 'Username or Email (Optional)',
    optionalIdentifierPlaceholder: 'Extra verification',
    newPasswordLabel: 'New Password (min 8 characters)',
    currentPasswordLabel: 'Current Password',
    confirmPasswordLabel: 'Confirm New Password',
    resetPasswordButton: 'Reset Password',
    findUsernameButton: 'Find Username',
    foundUsernameTitle: 'Your Account Username',
    fillUsernameAndLogin: 'Fill Username & Log in',
    alsoResetPassword: 'Also reset password',
    findUserEmailHint: (masked) => `Linked email: ${masked}`,
    resetSuccessTitle: 'Password Updated',
    resetSuccessSub: 'Your previous key has been retired. Save this brand-new Recovery Key now.',
    loginNowButton: 'Log in now',
    copyKey: 'Copy Key',
    keyCopied: 'Copied',
    downloadBackupTxt: 'Download Backup (.txt)',
    signupKeyTitle: 'Save Your Recovery Key',
    signupKeySub: 'This key lets you find your username or reset your password anytime — no email needed.',
    signupKeyWarning: 'Shown only once. We never store your plain Recovery Key on the server.',
    optionalLinkEmailLabel: 'Link Login Email (Optional)',
    optionalLinkEmailPlaceholder: 'you@example.com',
    linkEmailNowButton: 'Link Email',
    emailLinkedConfirm: 'Email linked to your account.',
    savedKeyEnterApp: 'I saved my key — Enter Cardora',
    securitySettingsTitle: 'Account Security',
    securitySettingsSub: 'Manage your Recovery Key, optional login email, and password.',
    securitySettingsAria: 'Account security settings',
    securityStatusProtected: 'Protected',
    securityStatusMissing: 'Not set yet',
    securityTabKey: 'Recovery Key',
    securityTabEmail: 'Login Email (Optional)',
    securityTabPassword: 'Change Password',
    generateKeyButton: 'Generate Recovery Key',
    regenerateKeyButton: 'Regenerate Key',
    recoveryKeyHint: 'Use this key on the login screen to reveal your username or reset your password.',
    recoveryKeyRegenWarning: 'Generating a new key immediately invalidates your previous key.',
    recoveryKeyShownOnce: 'This key is shown only once. Copy or download it before closing.',
    emailLinkedLabel: 'Linked email',
    emailNotLinkedLabel: 'No email linked',
    accountEmailHint: 'Sign in with this email instead of your username anytime (no emails are sent).',
    saveEmailButton: 'Save Email',
    removeEmailButton: 'Remove Email',
    emailSavedMsg: 'Login email updated.',
    emailRemovedMsg: 'Login email removed.',
    changePasswordButton: 'Update Password',
    passwordChangedMsg: 'Password updated and other sessions were signed out.',
    invalidEmailErr: 'Please enter a valid email address.',
    emailAlreadyTakenErr: 'That email is already linked to another account.',
    invalidRecoveryKeyErr: 'Invalid recovery key or account identifier.',
    wrongCurrentPasswordErr: 'Your current password is incorrect.',
    weakNewPasswordErr: 'New password must be between 8 and 128 characters.',
    passwordMismatchErr: 'Passwords do not match.',
    tooManyAttemptsErr: 'Too many attempts. Please wait a few minutes and try again.',
    genericRecoveryErr: 'Something went wrong. Please try again.',
    // Upgraded Bulk Add (EN)
    bulkDefaultCategoryLabel: 'Default category',
    bulkNewCatBtn: 'New',
    bulkNewCatPlaceholder: 'New category name...',
    bulkFormatGuideToggle: 'Format guide',
    bulkFormatGuidePipeLabel: 'Pipe or Tab columns:',
    bulkFormatGuideTaggedLabel: 'Tagged inline segments:',
    bulkFormatGuideEnrichLabel: 'Enrich existing word without repeating meaning:',
    bulkPasteSample: 'Paste sample',
    bulkMergeToggleLabel: 'Update matching existing words (merge synonyms, antonyms & category)',
    bulkMergeToggleHint: 'Existing notes and synonyms are safely preserved.',
    bulkPreviewTitle: 'Live preview',
    bulkPreviewNew: (n) => `${n} New`,
    bulkPreviewUpdates: (n) => `${n} Update${n === 1 ? '' : 's'}`,
    bulkPreviewMeanings: (n) => `${n} Meaning${n === 1 ? '' : 's'}`,
    bulkPreviewSyns: (n) => `${n} Synonym${n === 1 ? '' : 's'}`,
    bulkPreviewAnts: (n) => `${n} Antonym${n === 1 ? '' : 's'}`,
    bulkPreviewCats: (n) => `${n} Categor${n === 1 ? 'y' : 'ies'}`,
    bulkPreviewSkipped: (n) => `${n} Skipped`,
    bulkPreviewMore: (n) => `+ ${n} more...`,
    bulkBadgeNew: 'New',
    bulkBadgeUpdate: 'Update',
    bulkResultSummary: (added, updated, skipped) => {
      const parts: string[] = [];
      if (added > 0) parts.push(`${added} added`);
      if (updated > 0) parts.push(`${updated} updated`);
      if (skipped > 0) parts.push(`${skipped} skipped`);
      return parts.join(' · ') || 'No changes needed.';
    },
    bulkNoChangesNotice: 'All matched words already contain those exact details.',
    // Progress By Category & Word Levels (EN)
    progressTabDaily: 'Daily Activity',
    progressTabCategory: 'By Category',
    progressTabLevels: 'By Word Level',
    catInsightsTracked: 'Categories tracked',
    catInsightsStrongest: 'Strongest',
    catInsightsNeedsFocus: 'Needs focus',
    catSortLabel: 'Sort',
    catSortMostWords: 'Most Words',
    catSortLowestMastery: 'Lowest Mastery',
    catSortHighestMastery: 'Highest Mastery',
    catSortMostDue: 'Most Due',
    catWordsCount: (n) => `${n} word${n === 1 ? '' : 's'}`,
    catLegendMastered: 'Mastered',
    catLegendLearning: 'Learning',
    catLegendNew: 'New',
    catStatDue: (n) => `${n} due`,
    catStatHard: (n) => `${n} hard`,
    catActionLevels: 'Levels',
    catActionStudy: 'Study',
    catEmptyTitle: 'No categories yet',
    catEmptySub: 'Add words or create a category to see mastery breakdowns here.',
    levelFilterLabel: 'Category',
    levelFilterAll: 'All Categories',
    levelStageNew: 'New',
    levelStageLearning: 'Learning (Stage 1–2)',
    levelStageFamiliar: 'Familiar (Stage 3)',
    levelStageStrong: 'Strong (Stage 4)',
    levelStageMastered: 'Mastered (Stage 5)',
    levelStageHardest: 'Hardest / Missed',
    levelStageHardestHint: 'Unmastered cards with 1+ lapses',
    levelEmptySub: 'No cards in this category yet.',
    levelStudySelected: 'Study this category',
    levelSummaryMastery: (mastered, total, pct) => `${mastered} / ${total} mastered (${pct}%)`,
    // Smart Auto-Enrich (EN)
    bulkEnrichIncludeDone: 'Include already enriched',
    bulkEnrichSummaryCounts: (targets, skipped) =>
      `${targets} to enrich · ${skipped} already enriched`,
    // Unified Export Filter Panel (EN)
    exportPanelToggle: 'Filter & Export (PDF / CSV / JSON)',
    exportPanelTitle: 'Export & Filters',
    exportCategoriesLabel: 'Categories',
    exportAllCategories: 'All Categories',
    exportUncategorized: 'Uncategorized',
    exportLevelsLabel: 'Levels',
    exportAllLevels: 'All Levels',
    exportLevelNew: 'Unreviewed / New',
    exportLevelLearning: 'Learning',
    exportLevelFamiliar: 'Familiar / Strong',
    exportLevelMastered: 'Mastered',
    exportLevelHard: 'Hard / Lapsed',
    exportMatchedCount: (n) => `${n} word${n === 1 ? '' : 's'} matched for export`,
    exportNoMatch: 'No words match the selected filters.',
    // Mind Stream Mastered Sky (EN)
    skyMasteredCount: (n) => `${n} Mastered`,
    skyNextWave: 'Next wave',
    // Daily Memory Trail (EN)
    trailTitle: 'Daily Memory Trail',
    trailToday: 'Today',
    trailYesterday: 'Yesterday',
    trailPrevDayAria: 'Previous day',
    trailNextDayAria: 'Next day',
    trailFilterAll: 'All',
    trailFilterNew: 'New',
    trailFilterReviewed: 'Reviewed',
    trailFilterMastered: 'Mastered',
    trailFilterHard: 'Hard',
    trailWordCount: (n) => `${n} word${n === 1 ? '' : 's'}`,
    trailEmptyTitle: 'No words recorded on this day',
    trailEmptySub: 'Click any active bar above or start today’s review session.',
    trailEmptyNoWordsTracked: (count) =>
      `${count} review${count === 1 ? '' : 's'} logged on this day before per-word trail history was enabled.`,
    trailQuickReviewBtn: (n) => `Quick Review These ${n} Word${n === 1 ? '' : 's'}`,
    trailExitDayReview: 'Exit Day Review',
    trailDayReviewBadge: (dateLabel, count) => `Day Review: ${dateLabel} · ${count}`,
    trailStatusNew: 'New',
    trailStatusReviewed: 'Reviewed',
    trailStatusMastered: 'Mastered',
    trailStatusHard: 'Hard',
    trailShowLess: 'Hide details',
    trailShowMore: 'Quick peek',
    aiPackBtn: 'AI Study Pack',
    aiPackTitle: 'AI Study Pack',
    aiPackSubtitle: 'Pick a template and paste into ChatGPT, Gemini, or Claude',
    aiPackTplStory: 'Short Story',
    aiPackTplGame: 'Text Game',
    aiPackTplVisual: 'Visual / Comic',
    aiPackTplProduction: 'Writing Coach',
    aiPackTplDialogue: 'Dialogue',
    aiPackCopyBtn: 'Copy Prompt + Words',
    aiPackCopied: 'Copied!',
    aiPackDownloadMd: 'Download .md',
    aiPackDownloadTxt: 'Download .txt',
    aiPackPreviewShow: 'Show prompt preview',
    aiPackPreviewHide: 'Hide preview',
    listenLoopBtn: (n) => `Listen (${n})`,
    listenLoopPause: 'Pause',
    listenLoopResume: 'Resume',
    listenLoopNext: 'Next word',
    listenLoopStop: 'Stop',
    listenLoopProgress: (cur, total, word) => `${cur} / ${total} · ${word}`,
    listenLoopRecallHint: 'Pause & recall...',
    collocationsBtn: '+ Collocations',
    collocationsLoading: 'Finding...',
    collocationsAdded: 'Added',
    collocationsNone: 'No collocations found',
    collocationsOffline: 'Connect online to fetch collocations',
    collocationsError: 'Could not fetch collocations',
    youglishTooltip: 'Watch in real videos (YouGlish)',
    youglishShort: 'YouGlish',
    clozeHideAria: 'Hide word in example',
    clozeShowAria: 'Reveal word in example',
    clozeBlankTitle: 'Tap to reveal word',
    mnemonicLabel: 'Memory hook (optional)',
    mnemonicPlaceholder: 'Personal cue, rhyme, or visual link...',
    mnemonicBadge: 'Memory hook',
  },
};

export const STARTER_WORDS: Record<Lang, Array<{ word: string; meaning: string; category: string }>> = {
  fa: [
    { word: 'Ephemeral', meaning: 'زودگذر، کوتاه‌مدت', category: 'صفت' },
    { word: 'Serendipity', meaning: 'اتفاق خوشایند و ناگهانی', category: 'اسم' },
    { word: 'Resilient', meaning: 'تاب‌آور، انعطاف‌پذیر در سختی', category: 'صفت' },
    { word: 'Eloquent', meaning: 'فصیح، شیوا در بیان', category: 'صفت' },
    { word: 'Illuminate', meaning: 'روشن کردن، شفاف‌سازی کردن', category: 'فعل' },
    { word: 'Solitude', meaning: 'خلوت آرامش‌بخش', category: 'اسم' },
  ],
  en: [
    { word: 'Ephemeral', meaning: 'Lasting for a very short time', category: 'Adjectives' },
    { word: 'Serendipity', meaning: 'Finding something valuable by chance', category: 'Nouns' },
    { word: 'Resilient', meaning: 'Able to recover quickly from difficulties', category: 'Adjectives' },
    { word: 'Eloquent', meaning: 'Fluent and persuasive in speaking or writing', category: 'Adjectives' },
    { word: 'Illuminate', meaning: 'To light up or make something clear', category: 'Verbs' },
    { word: 'Solitude', meaning: 'A peaceful state of being alone', category: 'Nouns' },
  ],
};

export const PREVIEW_ORBIT_WORDS: Array<{ id: string; word: string; meaning: string }> = [
  { id: 'p1', word: 'Ephemeral', meaning: 'زودگذر' },
  { id: 'p2', word: 'Luminous', meaning: 'درخشان' },
  { id: 'p3', word: 'Serendipity', meaning: 'اتفاق شیرین' },
  { id: 'p4', word: 'Eloquent', meaning: 'شیوا' },
  { id: 'p5', word: 'Resilient', meaning: 'تاب‌آور' },
  { id: 'p6', word: 'Solitude', meaning: 'خلوت آرام' },
  { id: 'p7', word: 'Aesthetic', meaning: 'زیبایی‌شناختی' },
  { id: 'p8', word: 'Momentum', meaning: 'شتاب حرکت' },
];

const EXTRA_POS_TRANSLATIONS: Record<string, { fa: string; en: string }> = {
  pronoun: { fa: 'ضمیر', en: 'Pronouns' },
  pronouns: { fa: 'ضمیر', en: 'Pronouns' },
  ضمیر: { fa: 'ضمیر', en: 'Pronouns' },
  preposition: { fa: 'حرف اضافه', en: 'Prepositions' },
  prepositions: { fa: 'حرف اضافه', en: 'Prepositions' },
  'حرف اضافه': { fa: 'حرف اضافه', en: 'Prepositions' },
  conjunction: { fa: 'حرف ربط', en: 'Conjunctions' },
  conjunctions: { fa: 'حرف ربط', en: 'Conjunctions' },
  'حرف ربط': { fa: 'حرف ربط', en: 'Conjunctions' },
  interjection: { fa: 'حرف ندا', en: 'Interjections' },
  interjections: { fa: 'حرف ندا', en: 'Interjections' },
  'حرف ندا': { fa: 'حرف ندا', en: 'Interjections' },
  determiner: { fa: 'تعیین‌کننده', en: 'Determiners' },
  determiners: { fa: 'تعیین‌کننده', en: 'Determiners' },
  article: { fa: 'حرف تعریف', en: 'Articles' },
  articles: { fa: 'حرف تعریف', en: 'Articles' },
};

const BUILTIN_CATEGORY_KEY_MAP: Record<
  string,
  'catNoun' | 'catVerb' | 'catAdjective' | 'catAdverb' | 'catIdiom' | 'catMisc'
> = {
  noun: 'catNoun',
  nouns: 'catNoun',
  اسم: 'catNoun',
  اسامی: 'catNoun',
  verb: 'catVerb',
  verbs: 'catVerb',
  فعل: 'catVerb',
  افعال: 'catVerb',
  adjective: 'catAdjective',
  adjectives: 'catAdjective',
  adj: 'catAdjective',
  صفت: 'catAdjective',
  صفات: 'catAdjective',
  adverb: 'catAdverb',
  adverbs: 'catAdverb',
  adv: 'catAdverb',
  قید: 'catAdverb',
  قیود: 'catAdverb',
  idiom: 'catIdiom',
  idioms: 'catIdiom',
  phrase: 'catIdiom',
  phrases: 'catIdiom',
  'idiom & phrase': 'catIdiom',
  'idioms & phrases': 'catIdiom',
  'idioms and phrases': 'catIdiom',
  اصطلاح: 'catIdiom',
  اصطلاحات: 'catIdiom',
  عبارت: 'catIdiom',
  عبارات: 'catIdiom',
  'اصطلاح و عبارت': 'catIdiom',
  misc: 'catMisc',
  miscellaneous: 'catMisc',
  other: 'catMisc',
  general: 'catMisc',
  متفرقه: 'catMisc',
  سایر: 'catMisc',
};

export function formatCategoryName(name: string, lang: Lang): string {
  const trimmed = name.trim();
  if (!trimmed) return name;
  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const key = BUILTIN_CATEGORY_KEY_MAP[normalized];
  if (key) {
    return translations[lang][key];
  }
  const extra = EXTRA_POS_TRANSLATIONS[normalized];
  if (extra) {
    return extra[lang];
  }
  return trimmed;
}
