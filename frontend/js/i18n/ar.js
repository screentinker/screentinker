// Arabic translations (Modern Standard Arabic), every key of en.js.
//
// Machine-assisted: corrections by native speakers are welcome, key by key.
// A key added to en.js later falls back to English until it is translated (see lookup() in ../i18n.js).
//
// Conventions:
//   - Terms: screen/display = شاشة, device = جهاز, playlist = قائمة تشغيل, widget = أداة,
//     workspace = مساحة عمل, organization = مؤسسة, layout = تخطيط, video wall = جدار فيديو,
//     token = رمز, group = مجموعة, player = مشغّل, pairing = إقران, slide deck = عرض شرائح,
//     template = قالب, data source = مصدر بيانات, plugin = إضافة, kiosk = كشك.
//   - Product and protocol names, code and identifiers stay in Latin letters (BrightSign, API, SAML).
//   - Plurals: Arabic has six categories. Beside English's X_one / X_other, add X_two, X_few (3-10)
//     and X_many (11-99) where the noun changes; tn() falls back to X_other for the rest.
//   - Arrows that mean "forward" point left (←).
export default {
  // ---- navigation ----
  'nav.platform.cleanup': 'التنظيف',
  'nav.group.platform': 'المنصة',
  'nav.group.plugins': 'الإضافات',
  'nav.platform.overview': 'نظرة عامة',
  'nav.platform.users': 'المستخدمون',
  'nav.platform.orgs': 'المؤسسات',
  'nav.platform.billing': 'الخطط والمبيعات',
  'nav.platform.branding': 'الهوية البصرية',
  'nav.platform.system': 'النظام',
  'nav.platform.traffic': 'حركة البيانات',
  'nav.platform.plugins': 'الإضافات',
  'nav.platform.rollouts': 'طرح إصدارات المشغّل',
  'nav.platform.privacy': 'البيانات والخصوصية',
  'nav.group.devices': 'الشاشات',
  'nav.group.publish': 'النشر',
  'nav.group.create': 'الإنشاء',
  'nav.group.automate': 'الأتمتة',
  'nav.group.insights': 'التحليلات',
  'nav.group.workspace': 'مساحة العمل',
  'nav.new': 'جديد',
  'nav.members': 'الأعضاء',
  'nav.displays': 'الشاشات',
  'nav.content': 'المحتوى',
  'nav.playlists': 'قوائم التشغيل',
  'nav.layouts': 'التخطيطات',
  'nav.widgets': 'الأدوات',
  'nav.slides': 'الشرائح',
  'nav.data_sources': 'مصادر البيانات',
  'nav.reviews': 'المراجعات',
  'nav.schedule': 'الجدول',
  'nav.walls': 'جدران الفيديو',
  'nav.mixer': 'المازج',
  'nav.view_broadcast': 'البث',
  'nav.view_broadcast_on': 'عرض البث: المازج هو صفحتك الرئيسية. انتقل إلى العرض البسيط أو المتقدم من أعلى القائمة للوصول إلى كل شيء آخر.',
  'nav.bc.desk': 'المازج',
  'nav.bc.audio': 'الصوت',
  'nav.bc.cameras': 'الكاميرات',
  'nav.bc.graphics': 'الرسومات',
  'nav.bc.streams': 'البثوث',
  'nav.reports': 'التقارير',
  'nav.audience': 'الجمهور',
  'nav.servers': 'الخوادم',
  'nav.kiosk': 'الكشك التفاعلي',
  'nav.designer': 'المصمّم (سيُوقف قريبًا)',
  'nav.activity': 'النشاط',
  'nav.teams': 'الفرق',
  'nav.help': 'المساعدة',
  'nav.view_simple': 'بسيط',
  'nav.view_advanced': 'متقدم',
  'nav.view_advanced_on': 'العرض المتقدم: كل الميزات متاحة في القائمة وفي كل صفحة.',
  'nav.view_simple_on': 'العرض البسيط: الأساسيات فقط. يمكنك الانتقال إلى العرض المتقدم من أعلى القائمة في أي وقت.',
  'nav.settings': 'الإعدادات',
  'nav.subscription': 'الاشتراك',
  'nav.admin': 'الإدارة',
  'nav.corporate': 'الشركة',
  'nav.head_office': 'المقر الرئيسي',
  'nav.noc': 'مركز المراقبة',
  'nav.triggers': 'المشغّلات الشرطية',
  'nav.templates': 'القوالب',
  'nav.qr_codes': 'رموز QR',
  'nav.social': 'خلاصات التواصل الاجتماعي',
  'nav.alerts': 'التنبيهات',
  'nav.emergency_feeds': 'خلاصات الطوارئ',
  'nav.automation': 'الأتمتة',
  'nav.freshness': 'حداثة المحتوى',
  'nav.requests': 'الطلبات',
  'nav.energy': 'الطاقة',
  'nav.os_updates': 'تحديثات نظام التشغيل',
  'nav.experiments': 'التجارب',
  'nav.site_caches': 'أجهزة التخزين المؤقت',
  'nav.accessibility': 'إمكانية الوصول',
  'nav.org_overview': 'كل المؤسسات',
  'nav.queue': 'الدور الحالي',
  'nav.curbside': 'الاستلام من السيارة',
  'nav.toggle_menu': 'إظهار قائمة التنقل أو إخفاؤها',
  'nav.view_mode': 'العرض',
  'nav.update_badge': 'تحديث',
  'nav.update_badge_title': 'الإصدار {version} متاح. افتح صفحة النظام للتحديث.',

  // ---- shared words ----
  'common.close': 'إغلاق',
  'common.save': 'حفظ',
  'common.cancel': 'إلغاء',
  'common.delete': 'حذف',
  'common.edit': 'تعديل',
  'common.read_only_note': 'لديك صلاحية العرض فقط في مساحة العمل هذه، فيمكنك الاطلاع دون تغيير أي شيء هنا.',
  'common.admin_only_note': 'لا يمكن تغيير هذا إلا لمسؤول مساحة العمل. يمكنك الاطلاع عليه.',
  'common.create': 'إنشاء',
  'common.status': 'الحالة',
  'common.pending': 'قيد الانتظار',
  'common.preview': 'معاينة',
  'common.publish': 'نشر',
  'common.error': 'حدث خطأ ما.',
  'common.done': 'تم',
  'common.saving': 'جارٍ الحفظ...',
  'common.deleting': 'جارٍ الحذف...',
  'common.loading': 'جارٍ التحميل...',
  'common.checking': 'جارٍ التحقق...',
  'common.connected': 'متصل',
  'common.disconnected': 'غير متصل',
  'common.never': 'أبدًا',
  'common.just_now': 'الآن',
  'common.minutes_ago': 'قبل {n} د',
  'common.hours_ago': 'قبل {n} س',
  'common.days_ago': 'قبل {n} ي',
  'common.unknown': 'غير معروف',
  'common.ok': 'حسنًا',
  'common.request_failed_status': 'فشل الطلب ({status})',
  'confirm_delete.type_label': 'اكتب "{name}" للتأكيد',
  'confirm_delete.failed': 'فشل الإجراء',
  'dialog.confirm_title': 'يُرجى التأكيد',
  'dialog.notice_title': 'تنبيه',
  'dialog.prompt_title': 'أدخل قيمة',
  'lang_menu.label': 'لغة لوحة التحكم. تُحفظ في حسابك.',
  'lang_menu.apply': 'تطبيق',
  'folder_select.search': 'بحث…',
  'folder_select.all': 'الكل',
  'folder_select.unfiled': 'بلا مجلد',
  'folder_select.folders_matching': 'المجلدات المطابقة:',
  'folder_select.empty_hidden_one': 'مجلد فارغ واحد مخفي',
  'folder_select.empty_hidden_two': 'مجلدان فارغان مخفيان',
  'folder_select.empty_hidden_few': '{n} مجلدات فارغة مخفية',
  'folder_select.empty_hidden_many': '{n} مجلدًا فارغًا مخفيًا',
  'folder_select.empty_hidden_other': '{n} مجلد فارغ مخفي',
  'folder_select.no_match': 'لا توجد نتائج مطابقة.',
  'folder_select.more_matches': '{n} نتيجة مطابقة أخرى. ضيّق البحث أو اختر مجلدًا',

  // ---- app shell ----
  'app.remote.viewing_prefix': 'تعرض',
  'app.remote.viewing_suffix': 'على خادم آخر.',
  'app.remote.viewing_suffix_stale': 'على خادم آخر (لا يمكن الوصول إليه حاليًا، وتظهر آخر حالة معروفة).',
  'app.remote.writable': 'يمكنك تغيير قوائم التشغيل هنا. أما المحتوى والإعدادات فللقراءة فقط.',
  'app.remote.read_only': 'للقراءة فقط: لم يسمح هذا العميل بإجراء تغييرات من هنا.',
  'app.remote.back': 'العودة إلى هذا الخادم',
  'app.sandbox_disabled': 'عزل الأدوات (sandbox) معطّل. تعمل شيفرة الأدوات في هذه المؤسسة\nبوصول كامل إلى جلسات المستخدمين. أعد تفعيله من الإعدادات > الأمان.',
  'app.sandbox_open_settings': 'فتح الإعدادات',
  'app.updated': 'تم تحديث لوحة التحكم.',
  'app.reload_now': 'إعادة التحميل الآن',
  'app.session_expires_one': 'تنتهي الجلسة خلال دقيقة واحدة.',
  'app.session_expires_two': 'تنتهي الجلسة خلال دقيقتين.',
  'app.session_expires_few': 'تنتهي الجلسة خلال {n} دقائق.',
  'app.session_expires_many': 'تنتهي الجلسة خلال {n} دقيقة.',
  'app.session_expires_other': 'تنتهي الجلسة خلال {n} دقيقة.',
  'app.relogin': 'تسجيل الدخول مجددًا',
  'appearance.title': 'المظهر',
  'appearance.intro': 'اختر شكل لوحة التحكم في هذا المتصفح. لا تتأثر شاشاتك بذلك.',
  'appearance.theme.graphite.name': 'غرافيت',
  'appearance.theme.graphite.desc': 'خافت وهادئ، لتكون شاشاتك أكثر ما يلفت النظر في الصفحة.',
  'appearance.theme.control-room.name': 'غرفة التحكم',
  'appearance.theme.control-room.desc': 'غرفة إنتاج تلفزيوني: جدار شاشات، ومؤشر بث أحمر، وأزرار مضيئة، ورمز زمني.',
  'appearance.theme.light.name': 'فاتح',
  'appearance.theme.light.desc': 'التصميم نفسه لغرفة ساطعة الإضاءة.',
  'appearance.theme.classic.name': 'كلاسيكي',
  'appearance.theme.classic.desc': 'مظهر الإصدار 3 بتدرجاته اللونية.',
  'stats.prompt.title': 'هل تساعدنا في إظهار مدى انتشار ScreenTinker؟',
  'stats.prompt.body': 'معظم عمليات التثبيت خاصة، لذا لا نعرف عدد الشاشات المستخدمة. تؤدي المشاركة إلى إرسال معرّف عشوائي والإصدار وعدد الشاشات التي تشغّلها، ولا شيء غير ذلك أبدًا. يمكنك تغيير هذا في أي وقت من الإعدادات.',
  'stats.prompt.share': 'مشاركة',
  'stats.prompt.no': 'لا، شكرًا',
  'stats.prompt.thanks': 'شكرًا لك، ستتم مشاركة إحصاءات التثبيت',

  // ---- workspace switcher ----
  'switcher.create_title': 'مساحة عمل جديدة',
  'switcher.create_hint': 'مساحة العمل مجموعة مستقلة من الشاشات وقوائم التشغيل والوسائط داخل مؤسستك. تتم دعوة الأعضاء إلى كل مساحة عمل على حدة.',
  'switcher.create_name_label': 'الاسم',
  'switcher.create_name_placeholder': 'مثال: صالة البيع',
  'switcher.create_slug_label': 'المعرّف المختصر (اختياري، صالح للروابط)',
  'switcher.create_slug_hint': 'أحرف لاتينية صغيرة وأرقام وشرطات. يجب ألا يتكرر داخل المؤسسة.',
  'switcher.create_slug_placeholder': 'مثال: retail-floor',
  'switcher.create_submit': 'إنشاء مساحة العمل',
  'switcher.create_working': 'جارٍ الإنشاء...',
  'switcher.create_name_required': 'لا يمكن ترك الاسم فارغًا',
  'switcher.create_failed': 'تعذّر إنشاء مساحة العمل',
  'switcher.create_org_label': 'المؤسسة',
  'switcher.create_org_in': 'في: {name}',
  'switcher.create_org_placeholder': 'اختر مؤسسة',
  'switcher.create_org_required': 'يُرجى اختيار مؤسسة',
  'switcher.create_org_none': 'أنت لا تدير أي مؤسسة، لذا لا يوجد مكان لإنشاء مساحة عمل فيه.',
  'switcher.create_org_ask': 'اطلب من مالك مؤسستك أو من أحد مسؤوليها أن يجعلك مسؤولًا للمؤسسة (الأعضاء > المؤسسة بأكملها).',
  'switcher.manage_members': 'إدارة الأعضاء',
  'switcher.rename': 'إعادة تسمية مساحة العمل',
  'switcher.rename_slug_placeholder': 'مثال: studio-a',
  'switcher.rename_failed': 'فشلت إعادة التسمية',
  'switcher.devices_count_one': 'جهاز واحد',
  'switcher.devices_count_two': 'جهازان',
  'switcher.devices_count_few': '{n} أجهزة',
  'switcher.devices_count_many': '{n} جهازًا',
  'switcher.devices_count_other': '{n} جهاز',
  'switcher.no_devices': 'لا توجد أجهزة',
  'switcher.search_placeholder': 'البحث في المؤسسات…',
  'switcher.no_matches': 'لا توجد نتائج مطابقة',
  'switcher.slug': 'المعرّف المختصر',
  'switcher.slug_optional': '(اختياري، صالح للروابط)',
  'switcher.no_workspace': 'لا توجد مساحة عمل',
  'switcher.switch_no_token': 'لم يُرجع التبديل رمز وصول',
  'switcher.switch_failed': 'فشل التبديل إلى مساحة العمل',
  'switcher.remote_badge': 'بعيد',
  'noworkspace.title': 'لا توجد مساحات عمل بعد',
  'noworkspace.body': 'حسابك ليس عضوًا في أي مساحة عمل بعد. اطلب من المسؤول إضافتك إلى إحداها، ثم سجّل الدخول مجددًا.',
  'noworkspace.sign_out': 'تسجيل الخروج',
  'noworkspace.create_own': 'إنشاء مساحة العمل الخاصة بي',
  'noworkspace.invited_body': 'تمت دعوتك إلى مساحة عمل. اقبل الدعوة للانضمام إليها.',
  'noworkspace.own_body': 'حسابك ليس عضوًا في أي مساحة عمل بعد. أنشئ مساحة خاصة بك، أو اطلب من المسؤول إضافتك إلى إحداها.',
  'noworkspace.invited_by': 'دعوة من {email}',
  'noworkspace.accept': 'قبول',
  'noworkspace.create_failed': 'تعذّر إنشاء مساحة العمل. حاول مرة أخرى.',

  // ---- sign in ----
  'auth.next': 'التالي',
  'auth.error_email_required': 'أدخل عنوان بريدك الإلكتروني',
  'auth.sign_in': 'تسجيل الدخول',
  'auth.sign_out': 'تسجيل الخروج',
  'auth.create_account': 'إنشاء حساب',
  'auth.create_admin_account': 'إنشاء حساب المسؤول',
  'auth.email': 'البريد الإلكتروني',
  'auth.password': 'كلمة المرور',
  'auth.name': 'الاسم',
  'auth.placeholder_email': 'you@example.com',
  'auth.placeholder_password': '••••••••',
  'auth.placeholder_name': 'اسمك',
  'auth.placeholder_register_password': '8 أحرف على الأقل',
  'auth.subtitle_setup': 'أنشئ حساب المسؤول للبدء',
  'auth.subtitle_signin': 'سجّل الدخول لإدارة شاشاتك',
  'auth.trial_notice': 'تحصل الحسابات الجديدة على تجربة مجانية لخطة Pro مدتها 14 يومًا',
  'auth.divider_or': 'أو',
  'auth.signin_google': 'تسجيل الدخول باستخدام Google',
  'auth.signin_with': 'المتابعة باستخدام {provider}',
  'auth.sso_failed': 'فشل تسجيل الدخول الموحّد. يُرجى المحاولة مرة أخرى.',
  'auth.sso_org_hint': 'تستخدم مؤسستك تسجيل الدخول الموحّد.',
  'auth.signin_sso': 'المتابعة بتسجيل الدخول الموحّد',
  'auth.signin_generic_sso': 'الدخول عبر تسجيل الدخول الموحّد (SSO)',
  'auth.generic_sso_need_email': 'أدخل بريد عملك الإلكتروني أعلاه، ثم اختر الدخول عبر تسجيل الدخول الموحّد.',
  'auth.generic_sso_none': 'تسجيل الدخول الموحّد غير مُعدّ لعنوان البريد هذا. سجّل الدخول بكلمة المرور، أو اسأل المسؤول.',
  'auth.generic_sso_busy': 'محاولات تسجيل دخول كثيرة جدًا من هذه الشبكة. انتظر دقيقة ثم حاول مرة أخرى.',
  'auth.ldap_hint': 'تسجّل مؤسستك دخولك عبر دليل المستخدمين الخاص بها. استخدم كلمة مرور العمل.',
  'auth.ldap_invalid': 'البريد الإلكتروني أو كلمة المرور غير صحيحة',
  'auth.ldap_unavailable': 'تعذّر الوصول إلى دليل المستخدمين في مؤسستك. حاول مرة أخرى بعد قليل.',
  'auth.ldap_busy': 'محاولات كثيرة جدًا. انتظر دقيقة ثم حاول مرة أخرى.',
  'auth.ldap_use_local': 'استخدام كلمة مرور خاصة بهذا الموقع بدلًا من ذلك',
  'auth.sso_err_expired': 'استغرق تسجيل الدخول وقتًا طويلًا. يُرجى المحاولة مرة أخرى.',
  'auth.sso_err_bad_state': 'تعذّر التحقق من تسجيل الدخول. يُرجى البدء من جديد.',
  'auth.sso_err_no_code': 'لم يُرجع مزوّد الخدمة رمز تفويض.',
  'auth.sso_err_no_email': 'لم يشارك مزوّد الخدمة عنوان بريد إلكتروني.',
  'auth.sso_err_email_unverified': 'لم يتحقق مزوّد الخدمة من عنوان البريد الإلكتروني هذا.',
  'auth.sso_err_verification_failed': 'تعذّر علينا التحقق من تسجيل الدخول لدى مزوّد الخدمة.',
  'auth.sso_err_provider_refused': 'رفض مزوّد الخدمة تسجيل الدخول.',
  'auth.sso_err_provider_unavailable': 'لا يمكن الوصول إلى مزوّد الخدمة الآن.',
  'auth.sso_err_unknown_provider': 'مزوّد تسجيل الدخول هذا غير مُعدّ.',
  'auth.sso_err_registration_disabled': 'إنشاء الحسابات الجديدة معطّل على هذا الخادم.',
  'auth.sso_err_account_exists_local': 'يوجد حساب بهذا البريد الإلكتروني يستخدم كلمة مرور. سجّل الدخول بكلمة المرور بدلًا من ذلك.',
  'auth.sso_err_subject_mismatch': 'هذا البريد الإلكتروني مرتبط بالفعل بحساب آخر لدى مزوّد الخدمة.',
  'auth.sso_err_server_error': 'حدث خطأ أثناء إكمال تسجيل الدخول.',
  'auth.sso_required': 'تشترط مؤسستك تسجيل الدخول الموحّد. استخدم "المتابعة بتسجيل الدخول الموحّد" أعلاه، فلن تعمل كلمة المرور هنا.',
  'auth.sso_err_sso_required': 'تشترط مؤسستك استخدام تسجيل الدخول الموحّد الخاص بها. استخدم الخيار المخصص لمؤسستك.',
  'auth.sso_err_domain_not_allowed': 'لم تتحقق مؤسستك من نطاق البريد الإلكتروني هذا لتسجيل الدخول. اطلب من المسؤول التحقق منه في {brandName}.',
  'auth.sso_err_saml_transient_nameid': 'أرسل مزوّد هوية SAML في مؤسستك معرّف مستخدم مؤقتًا (transient). اطلب من المسؤول إعداد NameID دائم أو NameID بصيغة البريد الإلكتروني.',
  'auth.sso_err_account_exists_other_provider': 'يوجد حساب بهذا البريد الإلكتروني يسجّل الدخول عبر مزوّد خدمة آخر. استخدم ذلك المزوّد، أو اسأل المسؤول.',
  'auth.sso_err_account_disabled': 'أوقفت مؤسستك هذا الحساب. تواصل مع المسؤول إن كنت ترى أن ذلك خطأ.',
  'auth.sso_err_removed_from_org': 'أزال أحد المسؤولين هذا العنوان من هذه المؤسسة. للحصول على الوصول، اطلب دعوة من مسؤول مؤسستك.',
  'auth.sso_err_setup_code_required': 'لم يتم إعداد هذا الخادم بعد. أدخل رمز الإعداد من سجل الخادم، ثم سجّل الدخول مرة أخرى.',
  'auth.signin_microsoft': 'تسجيل الدخول باستخدام Microsoft',
  'auth.back_to_signin': 'العودة إلى تسجيل الدخول',
  'auth.mfa_title': 'المصادقة الثنائية',
  'auth.mfa_prompt': 'أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادقة.',
  'auth.mfa_code_label': 'رمز المصادقة',
  'auth.mfa_verify': 'تحقق',
  'auth.mfa_code_required': 'أدخل رمز المصادقة.',
  'auth.mfa_invalid': 'الرمز غير صحيح. حاول مرة أخرى.',
  'auth.mfa_recovery_hint': 'هل فقدت جهازك؟ أدخل أحد رموز الاسترداد بدلًا من ذلك.',
  'auth.verify_title': 'أكّد بريدك الإلكتروني',
  'auth.verify_body': 'أرسلنا رابط تحقق إلى',
  'auth.verify_resend': 'إعادة إرسال الرسالة',
  'auth.forgot_password': 'هل نسيت كلمة المرور؟',
  'auth.forgot_send': 'إرسال رابط إعادة التعيين',
  'auth.forgot_sent': 'إن كان لهذا العنوان حساب، فرابط إعادة التعيين في طريقه إليك. تحقق من بريدك الوارد.',
  'auth.new_password': 'كلمة المرور الجديدة',
  'auth.reset_submit': 'تعيين كلمة المرور الجديدة',
  'auth.reset_done': 'تم تحديث كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.',
  'auth.reset_failed': 'رابط إعادة التعيين غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.',
  'auth.verify_resent': 'إن كان هذا العنوان بحاجة إلى تأكيد، فقد أرسلنا رابطًا جديدًا.',
  'auth.verify_resend_failed': 'تعذّرت إعادة الإرسال الآن. حاول مرة أخرى بعد لحظات.',
  'auth.verify_ok': 'تم تأكيد البريد الإلكتروني. يمكنك تسجيل الدخول الآن.',
  'auth.verify_failed': 'رابط التحقق غير صالح أو انتهت صلاحيته. سجّل الدخول للحصول على رابط جديد.',
  'auth.verify_banner': 'يُرجى تأكيد عنوان بريدك الإلكتروني.',
  'auth.verify_banner_resend': 'إعادة الإرسال',
  'auth.support_access': 'وصول الدعم الفني',
  'auth.support_token_placeholder': 'الصق رمز الدعم',
  'auth.support_authenticate': 'المصادقة برمز الدعم',
  'auth.terms': 'شروط الخدمة',
  'auth.privacy': 'سياسة الخصوصية',
  'auth.error_email_password_required': 'البريد الإلكتروني وكلمة المرور مطلوبان',
  'auth.error_password_min_8': 'يجب ألا تقل كلمة المرور عن 8 أحرف',
  'auth.error_login_failed': 'فشل تسجيل الدخول',
  'auth.error_registration_failed': 'فشل إنشاء الحساب',
  'auth.error_paste_support_token': 'الصق رمز الدعم',
  'auth.error_support_failed': 'فشل دخول الدعم الفني',
  'auth.error_google_failed': 'فشل تسجيل الدخول باستخدام Google',
  'auth.error_microsoft_failed': 'فشل تسجيل الدخول باستخدام Microsoft',
  'auth.setup_code_label': 'رمز الإعداد',
  'auth.setup_code_hint': 'لا توجد حسابات على هذا الخادم بعد. يعرض سجل الخادم رمز إعداد يُستخدم مرة واحدة؛ أدخل أحدث رمز لإنشاء حساب المسؤول.',
  'auth.setup_code_needed': 'أدخل رمز الإعداد من سجل الخادم أولًا.',
  'auth.invite.welcome': 'دعاك {who} إلى {workspace} بدور {role}.',
  'auth.invite.welcome_anon': 'أنت مدعو إلى {workspace} بدور {role}.',
  'auth.invite.next_register': 'أنشئ حسابك بالبريد {email} للانضمام. هل لديك حساب بالفعل؟ اختر العودة إلى تسجيل الدخول.',
  'forcepw.title': 'تعيين كلمة مرور جديدة',
  'forcepw.subtitle': 'أنشأ أحد المسؤولين حسابك. اختر كلمة مرور خاصة بك للمتابعة.',
  'forcepw.current': 'كلمة المرور الحالية',
  'forcepw.new': 'كلمة المرور الجديدة',
  'forcepw.confirm': 'تأكيد كلمة المرور الجديدة',
  'forcepw.hint': '8 أحرف على الأقل.',
  'forcepw.submit': 'تعيين كلمة المرور',
  'forcepw.submitting': 'جارٍ الحفظ...',
  'forcepw.success': 'تم تحديث كلمة المرور',
  'forcepw.error_required': 'أدخل كلمة المرور الحالية والجديدة.',
  'forcepw.error_min8': 'يجب ألا تقل كلمة المرور عن 8 أحرف.',
  'forcepw.error_mismatch': 'كلمتا المرور غير متطابقتين.',
  'forcepw.error_generic': 'تعذّر تحديث كلمة المرور. حاول مرة أخرى.',

  // ---- getting started ----
  'gs.title': 'شغّل شاشتك الأولى',
  'gs.progress': 'اكتمل {done} من {total}',
  'gs.dismiss': 'إخفاء',
  'gs.device.title': 'توصيل شاشة',
  'gs.device.desc': 'افتح المشغّل على التلفاز (أو في علامة تبويب بالمتصفح)، ثم أدخل الرمز الذي يعرضه.',
  'gs.device.cta': 'إضافة شاشة',
  'gs.content.title': 'إضافة محتوى',
  'gs.content.desc': 'ارفع صورًا أو مقاطع فيديو، أو أضف صفحة ويب أو أداة.',
  'gs.content.cta': 'إضافة محتوى',
  'gs.playlist.title': 'وضع المحتوى في قائمة تشغيل',
  'gs.playlist.desc': 'قائمة التشغيل هي ترتيب العرض الذي تكرره شاشتك.',
  'gs.playlist.cta': 'قائمة تشغيل جديدة',
  'gs.playlist.cta_here': 'إضافة محتوى',
  'gs.assign.title': 'إرسالها إلى الشاشة',
  'gs.assign.desc': 'اختر ما تعرضه شاشتك. يتم التحديث خلال ثوانٍ قليلة.',
  'gs.assign.cta': 'اختيار ما يُعرض',
  'gs.assign.cta_here': 'اختيار قائمة تشغيل',
  'gs.reopen': 'إظهار قائمة خطوات البدء',

  // ---- help tips and help page ----
  'settings.help_tip': 'ملفك الشخصي وكلمة المرور وتسجيل الدخول بخطوتين، إضافة إلى رموز وصول API لعمليات التكامل، وأدوات تصدير بياناتك أو استيرادها.',
  'activity.help_tip': 'سجل بما تغيّر ومن غيّره: عمليات تسجيل الدخول، ورفع المحتوى، وأوامر الأجهزة، والتنبيهات. يفيد في معرفة سبب تغيّر ما كانت تعرضه شاشة ما.',
  'playlist.help_tip': 'قائمة التشغيل هي ترتيب العرض الذي تكرره الشاشة. أضف عناصر المحتوى، وحدد مدة عرض كل منها، ثم عيّن القائمة لشاشة أو مجموعة. تعرض الشاشة قائمة تشغيل واحدة في كل مرة ما لم يتجاوزها جدول.',
  'dashboard.help_tip': 'شاشاتك المتصلة. الأخضر = متصلة، والأحمر = غير متصلة. انقر على شاشة لاختيار ما تعرضه، أو الاطلاع على حالتها، أو التحكم بها عن بُعد.',
  'content.help_tip': 'ارفع مقاطع الفيديو والصور هنا. حدد عدة ملفات لرفعها دفعة واحدة. استخدم الرابط البعيد للبث من مصادر خارجية. انقر على صورة مصغّرة لمعاينتها.',
  'widget.help_tip': 'عناصر محتوى ديناميكية: ساعات حية، وطقس، وأشرطة RSS، ونصوص، وصفحات ويب، وخلاصات تواصل اجتماعي. أنشئ أداة ثم أضفها إلى قائمة تشغيل جهاز.',
  'designer.help_tip': 'أنشئ لافتات مخصصة بعناصر حية: ساعات، وطقس، وأشرطة RSS، وعدّادات تنازلية، ورموز QR. انشرها كأداة أو صدّرها بصيغة PNG.',
  'schedule.help_tip': 'تقويم أسبوعي. اسحب عبر فترة زمنية لإنشاء جدول، واسحب الكتلة لنقلها، واسحب حافتها السفلية لتغيير وقت انتهائها، أو انقر بالزر الأيمن لمزيد من الخيارات. الأولوية الأعلى هي التي تُطبّق، وجدول الشاشة نفسها يتجاوز جدول مجموعتها.',
  'report.help_tip': 'تحليلات إثبات العرض. اعرف ما عُرض ومتى وعلى أي جهاز. صفِّ النتائج حسب الفترة الزمنية والجهاز. صدّرها بصيغة CSV للتحقق من الإعلانات.',
  'kiosk.help_tip': 'أنشئ واجهات تفاعلية تعمل باللمس. أضف أزرارًا بأيقونات وإجراءات. تتضمن شاشة خمول تظهر بعد فترة من عدم النشاط. عيّنها للأجهزة كأداة.',
  'layout.help_tip': 'أنشئ تخطيطات شاشة متعددة المناطق. استخدم القوالب أو أنشئ تخطيطات مخصصة. اسحب المناطق لتحديد موضعها، وغيّر حجمها من مقبض الزاوية. عيّن التخطيطات للأجهزة من علامة تبويب قائمة التشغيل.',
  'wall.help_tip': 'ادمج عدة شاشات في شاشة كبيرة واحدة. حدد حجم الشبكة، واسحب الأجهزة إلى مواضعها، واضبط تعويض الإطار. عيّن المحتوى ليُعرض عبر جميع الأجهزة.',
  'team.help_tip': 'أنشئ فرقًا لمشاركة الأجهزة مع مستخدمين آخرين. يدير المالكون الفريق، ويمكن للمحررين تغيير المحتوى وقوائم التشغيل، أما المشاهدون فيمكنهم المراقبة فقط.',
  'help.title': 'مركز المساعدة',
  'help.subtitle': 'أدلة سريعة وأسئلة شائعة',
  'help.faq': 'الأسئلة الشائعة',
  'help.shortcuts': 'اختصارات لوحة المفاتيح',
  'help.shortcut_esc': 'إعادة تعيين مشغّل الويب (في صفحة المشغّل)',
  'help.shortcut_f': 'تبديل ملء الشاشة (مشغّل الويب)',
  'help.full_guide': 'اقرأ الدليل الكامل مع لقطات الشاشة',

  // ---- screens page ----
  'dashboard.drag_hint': 'اسحب شاشة لإعادة ترتيبها، أو أفلتها على مجموعة لإضافتها إليها.',
  'dashboard.drag_to_reorder': 'اسحب لإعادة الترتيب',
  'dashboard.select_for_wall': 'تحديد لجدار الفيديو',
  'dashboard.select_all': 'الكل',
  'dashboard.invert_selection': 'عكس التحديد',
  'dashboard.add_to_group': 'إضافة إلى مجموعة',
  'dashboard.create_group_and_add': 'إنشاء مجموعة والإضافة إليها',
  'dashboard.remove_from_group': 'إزالة من المجموعة',
  'dashboard.cancel_selection': 'إلغاء',
  'dashboard.create_wall': 'إنشاء جدار فيديو',
  'dashboard.selection_count_other': 'عدد الشاشات المحددة: {n}',
  'dashboard.device_orphan_tip_one': 'عنصر واحد معيّن لمنطقة غير موجودة في تخطيط هذا الجهاز. افتح الجهاز لإعادة تعيينه',
  'dashboard.device_orphan_tip_two': 'عنصران معيّنان لمنطقة غير موجودة في تخطيط هذا الجهاز. افتح الجهاز لإعادة تعيينهما',
  'dashboard.device_orphan_tip_few': '{n} عناصر معيّنة لمنطقة غير موجودة في تخطيط هذا الجهاز. افتح الجهاز لإعادة تعيينها',
  'dashboard.device_orphan_tip_many': '{n} عنصرًا معيّنًا لمنطقة غير موجودة في تخطيط هذا الجهاز. افتح الجهاز لإعادة تعيينها',
  'dashboard.device_orphan_tip_other': '{n} عنصر معيّن لمنطقة غير موجودة في تخطيط هذا الجهاز. افتح الجهاز لإعادة تعيينها',
  'dashboard.device_ota_stuck': 'يتوفر تحديث (الإصدار {version})، وعدد محاولات التثبيت الفاشلة: {n}. يلزم التحديث يدويًا',
  'dashboard.title': 'الشاشات',
  'dashboard.subtitle': 'كل ما تعرضه شاشاتك في مكان واحد',
  'dashboard.add': 'إضافة شاشة',
  'dashboard.create_group': '+ مجموعة',
  'dashboard.search': 'البحث في الشاشات...',
  'dashboard.all_status': 'كل الحالات',
  'dashboard.app_version_tip': 'إصدار تطبيق المشغّل',
  'dashboard.app_behind_tip': 'أقدم من التطبيق الذي يوفّره هذا الخادم (الإصدار {version})',
  'dashboard.apk_key_mismatch': 'التحديث محظور',
  'dashboard.filter.by_version': 'إصدار التطبيق',
  'dashboard.filter.version_behind': 'أقدم من الإصدار {version} ({n})',
  'dashboard.filter.offline_silent': 'غير متصلة · بلا إشارة',
  'dashboard.filter.offline_crashed': 'غير متصلة · تعطّل',
  'dashboard.filter.offline_clean': 'غير متصلة · إغلاق سليم',
  'dashboard.filter.offline_by_reason': 'غير متصلة حسب السبب',
  'dashboard.filter.all_tags': 'كل الوسوم',
  'dashboard.filter.by_tag': 'إظهار الشاشات التي تحمل هذا الوسم فقط',
  'dashboard.card_fields': 'تفاصيل البطاقة',
  'dashboard.field.version': 'إصدار التطبيق',
  'dashboard.field.battery': 'البطارية',
  'dashboard.field.wifi': 'Wi-Fi',
  'dashboard.field.storage': 'التخزين',
  'dashboard.online': 'متصلة',
  'dashboard.offline': 'غير متصلة',
  'dashboard.awaiting_pairing': 'بانتظار الإقران',
  'dashboard.no_preview': 'لا تتوفر معاينة',
  'dashboard.total_displays': 'إجمالي الشاشات',
  'dashboard.ungrouped': 'بلا مجموعة',
  'dashboard.no_displays': 'وصّل شاشتك الأولى',
  'dashboard.no_displays_desc': 'افتح تطبيق ScreenTinker على تلفاز، أو جرّب مشغّل الويب من {brandName} في علامة تبويب أخرى، ثم انقر على إضافة شاشة واكتب الرمز الذي يظهر. يستغرق ذلك نحو دقيقتين.',
  'dashboard.failed_to_load': 'تعذّر تحميل شاشاتك',
  'dashboard.unknown_playlist': 'قائمة تشغيل غير معروفة',
  'dashboard.mixed_playlists': 'قوائم تشغيل مختلفة',
  'dashboard.playlist_label': 'قائمة التشغيل: {name}',
  'dashboard.devices_count_one': 'جهاز واحد',
  'dashboard.devices_count_two': 'جهازان',
  'dashboard.devices_count_few': '{n} أجهزة',
  'dashboard.devices_count_many': '{n} جهازًا',
  'dashboard.devices_count_other': '{n} جهاز',
  'dashboard.online_count': 'المتصلة: {n}',
  'dashboard.set_playlist_placeholder': 'تعيين قائمة تشغيل...',
  'dashboard.send_command_placeholder': 'إرسال أمر...',
  'dashboard.manage': 'إدارة',
  'dashboard.group_sync.label': 'المزامنة',
  'dashboard.group_sync.hint': 'عرض قائمة التشغيل المشتركة لهذه المجموعة بتزامن تام عبر شاشاتها: تبدأ العناصر وتنتهي معًا، وتبقى متزامنة حتى دون إنترنت (تتبع كل شاشة ساعة وجدولًا مشتركين). يتطلب ذلك تعيين قائمة تشغيل للمجموعة، وتُتجاهل أي شاشة تعرض قائمة مختلفة.',
  'dashboard.group_sync.resync': 'إعادة المزامنة الآن',
  'dashboard.group_sync.resync_hint': 'دفع كل شاشات هذه المجموعة إلى التوافق مع الجدول المشترك فورًا.',
  'dashboard.group_sync.toast_on': 'تم تفعيل العرض المتزامن',
  'dashboard.group_sync.toast_off': 'تم إيقاف العرض المتزامن',
  'dashboard.group_sync.toast_resync': 'تم إرسال أمر إعادة المزامنة إلى المجموعة',
  'dashboard.group_sync.backend_auto': 'المزامنة: تلقائية',
  'dashboard.group_sync.backend_screentinker': 'المزامنة: قياسية',
  'dashboard.group_sync.backend_brightsign': 'المزامنة: BrightSign',
  'dashboard.group_sync.backend_hint': 'بروتوكول المزامنة الذي تستخدمه هذه المجموعة. يعمل القياسي مع كل أنواع المشغّلات ويُبقي الشاشات متوافقة بدقة الثانية، دون جهاز قائد ودون إنترنت. أما BrightSign فدقيق على مستوى الإطار، لكنه لا يعمل إلا إذا كانت كل شاشات المجموعة من BrightSign وعلى الشبكة نفسها، ويزامن الفيديو فقط. يختار التلقائي BrightSign عندما تستطيع المجموعة تشغيله فعلًا، ويختار القياسي في غير ذلك.',
  'dashboard.group_sync.toast_backend': 'تم تحديث بروتوكول المزامنة',
  'dashboard.group_sync.toast_downgraded': 'تم الحفظ، لكن لا يمكن لهذه المجموعة تشغيل هذا البروتوكول:',
  'dashboard.group_sync.effective_screentinker': 'قياسية',
  'dashboard.group_sync.effective_brightsign': 'BrightSign',
  'dashboard.group_sync.reason_explicit': 'محددة من قائمة المزامنة',
  'dashboard.group_sync.reason_all_brightsign': 'كل الشاشات من BrightSign',
  'dashboard.group_sync.reason_split_network': 'الشاشات على شبكات مختلفة',
  'dashboard.group_sync.reason_split_network_multicast': 'الشاشات على شبكات مختلفة، ولا يمكن لمزامنة BrightSign العبور بينها',
  'dashboard.group_sync.reason_non_brightsign_one': 'شاشة واحدة ليست من BrightSign',
  'dashboard.group_sync.reason_non_brightsign_two': 'شاشتان ليستا من BrightSign',
  'dashboard.group_sync.reason_non_brightsign_few': '{n} شاشات ليست من BrightSign',
  'dashboard.group_sync.reason_non_brightsign_other': '{n} شاشة ليست من BrightSign',
  'dashboard.group_sync.reason_empty_native': 'المجموعة فارغة، وتحتاج مزامنة BrightSign إلى شاشات BrightSign',
  'dashboard.group_sync.reason_empty': 'لا توجد شاشات في المجموعة',
  'dashboard.group_sync.reason_not_all_brightsign': 'ليست كل الشاشات من BrightSign',
  'dashboard.manage_tooltip': 'إضافة أجهزة أو إزالتها',
  'dashboard.delete_group_tooltip': 'حذف المجموعة',
  'dashboard.talk_all': 'التحدث إلى الجميع',
  'dashboard.talk_group': 'تحدث',
  'dashboard.talk.end': 'إنهاء',
  'dashboard.talk.on_air': 'على الهواء: تتحدث إلى المجموعة',
  'dashboard.talk.failed': 'تعذّر بدء البث الصوتي',
  'dashboard.talk.no_devices': 'لم يتمكن أي جهاز ضمن النطاق من الانضمام إلى البث الصوتي',
  'dashboard.no_devices_in_group': 'لا توجد أجهزة في هذه المجموعة. انقر على إدارة لإضافة أجهزة.',
  'dashboard.manage_group_subtitle': 'حدد الأجهزة لإضافتها إلى هذه المجموعة',
  'dashboard.draft_suffix': '(مسودة)',
  'dashboard.cmd.screen_on': 'تشغيل الشاشة',
  'dashboard.cmd.screen_off': 'إطفاء الشاشة',
  'dashboard.cmd.restart_app': 'إعادة تشغيل التطبيق',
  'dashboard.cmd.check_update': 'التحقق من التحديثات',
  'dashboard.cmd.reboot': 'إعادة تشغيل الجهاز',
  'dashboard.cmd.shutdown': 'إيقاف التشغيل',
  'dashboard.cmd.set_server_url': 'تغيير عنوان الخادم',
  'dashboard.cmd.identify': 'تمييز الشاشات',
  'dashboard.set_server_url_prompt': 'عنوان الخادم الجديد لكل أجهزة "{group}" (العدد: {n}). تتحقق كل شاشة من إمكانية الوصول إليه ولا تنتقل إلا إذا نجح ذلك:',
  'dashboard.set_server_url_confirm': 'هل تريد توجيه كل أجهزة "{group}" (العدد: {n}) إلى {url}؟ تحتفظ الشاشات التي لا يمكنها الوصول إليه بخادمها الحالي.',
  'dashboard.ws_set_server_url': 'الانتقال إلى خادم جديد',
  'dashboard.ws_set_server_url_tip': 'توجيه كل أجهزة مساحة العمل هذه إلى عنوان خادم جديد (نقل الخادم). للمسؤولين فقط. تتحقق كل شاشة من إمكانية الوصول إلى العنوان قبل الانتقال.',
  'dashboard.ws_set_server_url_no_ws': 'انتقل إلى مساحة عمل أولًا.',
  'dashboard.ws_identify': 'تمييز الشاشات',
  'dashboard.ws_identify_tip': 'تعرض كل شاشة في مساحة العمل هذه اسمها ورمز QR لصفحتها لبضع ثوانٍ. للمسؤولين فقط.',
  'dashboard.ws_identify_failed': 'تعذّر إرسال أمر التمييز إلى الشاشات',
  'dashboard.prompt_group_name': 'اسم المجموعة:',
  'dashboard.error_pairing_code': 'أدخل رمز إقران صالحًا من 6 أرقام',
  'dashboard.confirm_add_to_group': '{name} موجودة بالفعل في: {groups}\n\nهل تريد إضافتها إلى "{target}" أيضًا؟',
  'dashboard.confirm_move_to_group': '{name} موجودة حاليًا في: {groups}\n\nهل تريد نقلها إلى "{target}"؟',
  'dashboard.confirm_assign_playlist': 'هل تريد تعيين قائمة التشغيل "{playlist}" للمجموعة "{group}"؟ تحتفظ الشاشات التي لها قائمة تشغيل خاصة بقائمتها.',
  'dashboard.confirm_destructive_command': 'هل تريد تنفيذ "{cmd}" على كل أجهزة "{group}" (العدد: {n})؟\n\nلا يمكن التراجع عن هذا.',
  'dashboard.confirm_delete_group': 'هل تريد حذف هذه المجموعة؟ لن تتأثر الأجهزة.',
  'dashboard.plan_paused.trial_expired': 'متوقفة مؤقتًا: انتهت الفترة التجريبية. اختر خطة للاستئناف',
  'dashboard.plan_paused.device_limit': 'متوقفة مؤقتًا: تجاوزت حد الشاشات في خطتك',
  'dashboard.toast.move_partial': 'تعذّرت إزالتها من {group}، ولا تزال في المجموعتين',
  'dashboard.toast.display_paired': 'تم توصيل الشاشة!',
  'dashboard.toast.display_replaced': 'تم إقران المشغّل، وحلّ محل الشاشة المستوردة.',
  'dashboard.toast.group_created': 'تم إنشاء المجموعة',
  'dashboard.toast.group_deleted': 'تم حذف المجموعة',
  'dashboard.toast.already_in_group': '{name} موجودة بالفعل في {group}',
  'dashboard.toast.moved_device': 'تم نقل {name} إلى {group}',
  'dashboard.toast.removed_device_one': 'تمت إزالة {name} من مجموعة واحدة',
  'dashboard.toast.removed_device_two': 'تمت إزالة {name} من مجموعتين',
  'dashboard.toast.removed_device_few': 'تمت إزالة {name} من {n} مجموعات',
  'dashboard.toast.removed_device_other': 'تمت إزالة {name} من {n} مجموعة',
  'dashboard.toast.playlist_assigned_one': 'تم تعيين قائمة التشغيل لجهاز واحد',
  'dashboard.toast.playlist_assigned_two': 'تم تعيين قائمة التشغيل لجهازين',
  'dashboard.toast.playlist_assigned_few': 'تم تعيين قائمة التشغيل إلى {n} أجهزة',
  'dashboard.toast.playlist_assigned_many': 'تم تعيين قائمة التشغيل إلى {n} جهازًا',
  'dashboard.toast.playlist_assigned_other': 'تم تعيين قائمة التشغيل إلى {n} جهاز',
  'dashboard.toast.playlist_kept_other_one': 'تحتفظ شاشة واحدة بقائمة تشغيل أخرى (خاصة بها، أو من جدول، أو جدار، أو مجموعة ذات أولوية أعلى).',
  'dashboard.toast.playlist_kept_other_two': 'تحتفظ شاشتان بقائمة تشغيل أخرى (خاصة بهما، أو من جدول، أو جدار، أو مجموعة ذات أولوية أعلى).',
  'dashboard.toast.playlist_kept_other_few': 'تحتفظ {n} شاشات بقائمة تشغيل أخرى (خاصة بها، أو من جدول، أو جدار، أو مجموعة ذات أولوية أعلى).',
  'dashboard.toast.playlist_kept_other_other': 'تحتفظ {n} شاشة بقائمة تشغيل أخرى (خاصة بها، أو من جدول، أو جدار، أو مجموعة ذات أولوية أعلى).',
  'dashboard.toast.command_sent': 'تم إرسال "{cmd}" إلى {sent} من أصل {total} من الأجهزة',
  'dashboard.toast.command_sent_with_offline': 'تم إرسال "{cmd}" إلى {sent} من أصل {total} من الأجهزة (غير المتصلة: {offline})',
  'dashboard.toast.command_unsupported_n': 'تم تخطي {n}، لأن مشغّلاتها لا تدعم هذا الأمر.',
  'dashboard.toast.added_to_group_one': 'تمت إضافة شاشة واحدة إلى المجموعة',
  'dashboard.toast.added_to_group_two': 'تمت إضافة شاشتين إلى المجموعة',
  'dashboard.toast.added_to_group_few': 'تمت إضافة {n} شاشات إلى المجموعة',
  'dashboard.toast.added_to_group_other': 'تمت إضافة {n} شاشة إلى المجموعة',
  'dashboard.toast.removed_from_group_one': 'تمت إزالة شاشة واحدة من المجموعة',
  'dashboard.toast.removed_from_group_two': 'تمت إزالة شاشتين من المجموعة',
  'dashboard.toast.removed_from_group_few': 'تمت إزالة {n} شاشات من المجموعة',
  'dashboard.toast.removed_from_group_other': 'تمت إزالة {n} شاشة من المجموعة',
  'dashboard.waiting_for_player': 'بانتظار مشغّل',
  'dashboard.pair_player_btn': 'إقران مشغّل',
  'dashboard.mirror_badge': 'نسخة مطابقة',
  'dashboard.mirrors_badge_one': '+ نسخة مطابقة واحدة',
  'dashboard.mirrors_badge_two': '+ نسختان مطابقتان',
  'dashboard.mirrors_badge_few': '+{n} نسخ مطابقة',
  'dashboard.mirrors_badge_other': '+{n} نسخة مطابقة',
  'dashboard.mirror_badge_tip': 'رابط الشاشة نفسه مفتوح في أكثر من مكان. تعرض كل نسخة مطابقة محتوى الشاشة الأصلية.',
  'dashboard.wall.select_two': 'حدد شاشتين على الأقل',
  'dashboard.wall.prompt_name': 'أدخل اسمًا لجدار الفيديو هذا:',
  'dashboard.wall.default_name': 'جدار {date}',
  'dashboard.wall.created': 'تم إنشاء جدار الفيديو',
  'dashboard.wall.tiles_one': 'شاشة واحدة',
  'dashboard.wall.tiles_two': 'شاشتان',
  'dashboard.wall.tiles_few': '{n} شاشات',
  'dashboard.wall.tiles_other': '{n} شاشة',
  'dashboard.wall.all_online': 'كلها متصلة',
  'dashboard.wall.some_online': 'المتصلة: {online} من {total}',
  'dashboard.wall.member_title': '{name}: {status}. فتح معلومات الجهاز وعناصر التحكم',
  'dashboard.wall.count_one': 'جدار واحد',
  'dashboard.wall.count_two': 'جداران',
  'dashboard.wall.count_few': '{n} جدران',
  'dashboard.wall.count_many': '{n} جدارًا',
  'dashboard.wall.count_other': '{n} جدار',
  'dashboard.screenshot_alt': 'لقطة شاشة',
  'dashboard.bulk_partial': 'تم تغيير {done}، وتعذّر تغيير {failed}: {reason}',
  'dashboard.remote.no_answer': 'لم يستجب ذلك الخادم',
  'dashboard.remote.showing_last_state': 'تظهر آخر حالة تلقاها هذا الخادم: {error}',
  'dashboard.remote.no_screens': 'لا توجد شاشات مشتركة من هذا الخادم.',
  'dashboard.this_device': 'هذا الجهاز',

  // ---- add screen ----
  'add_display.title': 'إضافة شاشة',
  'add_display.intro': 'اكتب الرمز المكوّن من 6 أرقام الذي تعرضه شاشتك.',
  'add_display.pairing_code': 'رمز الإقران',
  'add_display.display_name': 'اسم الشاشة (اختياري)',
  'add_display.name_placeholder': 'مثال: تلفاز الردهة',
  'add_display.no_storage': 'لا يمكن لهذا المشغّل البقاء مقترنًا (مصدر متصفح في vMix، أو كشك يُعاد ضبطه)',
  'add_display.no_storage_hint': 'ينشئ الشاشة هنا ويعطيك رابطًا تلصقه في المشغّل بدلًا من رمز الإقران.',
  'add_display.intro_no_storage': 'أدخل اسمًا للشاشة. ستحصل على رابط تلصقه في المشغّل دون الحاجة إلى رمز إقران.',
  'add_display.create_btn': 'إنشاء الشاشة',
  'add_display.created_intro': 'تم إنشاء الشاشة. الصق هذا الرابط في المشغّل: فهو يعرّف هذه الشاشة، لتعود الشاشة نفسها في كل مرة يُعاد فيها تشغيله.',
  'add_display.need_player': 'هل تحتاج إلى تطبيق مشغّل؟ ثبّت أحدها للحصول على رمز إقران:',
  'add_display.android_apk': 'Android APK',
  'add_display.web_player': 'مشغّل الويب',
  'add_display.raspberry_pi': 'Raspberry Pi',
  'add_display.windows': 'Windows',
  'add_display.owner_prompt': 'هل تجهّز شاشة Android جديدة أو أُعيد ضبطها إلى إعدادات المصنع؟ سجّل التطبيق مالكًا للجهاز (device owner) لإتاحة التحديثات الصامتة وإعادة التشغيل ووضع الكشك:',
  'add_display.owner_qr_btn': 'إظهار رمز QR لمالك الجهاز',
  'add_display.pair_btn': 'توصيل الشاشة',
  'add_display.server_url_label': 'عنوان الخادم',
  'add_display.server_url_hint': 'استخدم هذا العنوان عند إعداد تطبيق Android',
  'add_display.all_downloads': 'كل المشغّلات والتنزيلات',
  'add_display.no_code_yet': 'ليس لديك رمز بعد؟ احصل على تطبيق المشغّل',
  'add_display.advanced_options': 'خيارات متقدمة',
  'add_display.all_downloads_hint': '– BrightSign وLG webOS وSamsung Tizen وغيرها، ولكل منها دليل إعداد.',
  'add_display.smart_tv_prefix': 'أجهزة التلفاز الذكية (LG/Samsung): افتح المتصفح المدمج وانتقل إلى',
  'add_display.flash_prompt': 'هل تثبّت البرنامج الثابت على وحدة تحكم ESP32 من Seeed/Elecrow (جدار LED، أو ورق إلكتروني، أو CrowPanel)؟',
  'add_display.flash_link': 'فتح مثبّت البرنامج الثابت ←',
  'add_display.replaces_label': 'تحلّ محل',
  'add_display.replaces_none': 'لا شيء (شاشة جديدة)',
  'add_display.replaces_hint': 'شاشة مستوردة تنتظر مشغّلًا. ينتقل اسمها وقائمة تشغيلها وموضعها في جدار الفيديو ومجموعاتها وجداولها إلى هذا المشغّل.',
  'add_display.replaces_group_waiting': 'بانتظار مشغّل',
  'add_display.replaces_group_offline': 'استبدال شاشة غير متصلة',
  'add_display.replaces_offline_hint': 'استبدال شاشة غير متصلة: ينتقل اسمها وقائمة تشغيلها وموضعها في جدار الفيديو ومجموعاتها وجداولها وتجاوزاتها إلى هذا المشغّل، وتُزال الشاشة القديمة. إذا عاد المشغّل القديم إلى العمل، فأقرنه مجددًا.',
  'add_display.replace_confirm': 'هل تريد استبدال "{name}" بهذا المشغّل؟ ينتقل اسمها وقائمة تشغيلها وموضعها في جدار الفيديو ومجموعاتها وجداولها وتجاوزاتها إلى المشغّل الجديد، وتُزال "{name}". إذا عاد مشغّلها القديم إلى العمل، فيجب إقرانه مجددًا.',

  // ---- API tokens ----
  'apitoken.title': 'رموز وصول API',
  'apitoken.desc': 'رموز وصول شخصية لواجهة API العامة، مقصورة على مساحة العمل هذه. تعامل معها ككلمات المرور، فكل من يملك الرمز يمكنه التصرف باسمك هنا.',
  'apitoken.docs_link': 'هل واجهة API جديدة عليك؟ اطّلع على التوثيق الكامل ←',
  'apitoken.portal_url_label': 'رابط بوابة الوكالات',
  'apitoken.invite_label': 'دعوة قابلة للنسخ، أرسلها إلى الوكالة:',
  'apitoken.invite_text': 'انتقل إلى {url} والصق مفتاح الوصول هذا: {key}',
  'apitoken.copy_invite': 'نسخ الدعوة',
  'apitoken.name_placeholder': 'مثال: تكامل الوكالة',
  'apitoken.scope_read': 'قراءة فقط',
  'apitoken.scope_write': 'قراءة وكتابة',
  'apitoken.scope_full': 'كامل (يشمل أوامر الأجهزة)',
  'apitoken.scope_agency': 'وكالة (الرفع إلى قوائم تشغيل محددة فقط)',
  'apitoken.agency_playlists_label': 'قوائم التشغيل التي يمكن لرمز الوكالة هذا النشر فيها',
  'apitoken.agency_playlists_hint': 'يمكن للرمز رفع عناصر محددة بتواريخ وإضافتها إلى هذه القوائم فقط. تصل الإضافات كمسودات لتنشرها أنت.',
  'apitoken.agency_needs_playlists': 'حدد قائمة تشغيل واحدة على الأقل لرمز الوكالة.',
  'apitoken.agency_no_playlists': 'أنشئ قائمة تشغيل أولًا، إذ يجب أن يستهدف رمز الوكالة قائمة واحدة على الأقل.',
  'apitoken.targets_label': 'القوائم المحددة:',
  'apitoken.edit_targets': 'تعديل قوائم التشغيل',
  'apitoken.zoned_playlist_reason': 'معيّنة لمنطقة، وتحتاج الوكالات إلى قائمة تشغيل بملء الشاشة',
  'apitoken.targets_updated': 'تم تحديث القوائم المحددة',
  'apitoken.auto_publish_label': 'نشر تلقائي (تخطي موافقتي)',
  'apitoken.auto_publish_hint': 'متوقف (افتراضي): تنتظر الإضافات كمسودات لتنشرها. مفعّل: تُنشر فورًا، وهذا للوكالات التي تثق بها تمامًا فقط.',
  'apitoken.auto_publish_on': 'النشر التلقائي مفعّل',
  'apitoken.agency_folder_label': 'مجلد الرفع',
  'apitoken.agency_folder_hint': 'المكان الذي تصل إليه ملفات هذه الوكالة. اتركه على التلقائي لإنشاء مجلد باسم الرمز؛ يمكن للوكالة استخدام مجلداته الفرعية ولا شيء غيرها.',
  'apitoken.agency_folder_auto': 'إنشاء مجلد تلقائيًا (Agency — <name>)',
  'apitoken.folder_label': 'المجلد:',
  'apitoken.folder_root': 'جذر المكتبة',
  'apitoken.edit_folder': 'المجلد',
  'apitoken.folder_updated': 'تم تحديث مجلد الرفع',
  'apitoken.create': 'إنشاء رمز وصول',
  'apitoken.none': 'لا توجد رموز وصول بعد.',
  'apitoken.col_token': 'الرمز',
  'apitoken.col_name': 'الاسم',
  'apitoken.col_scope': 'النطاق',
  'apitoken.col_created': 'تاريخ الإنشاء',
  'apitoken.col_last_used': 'آخر استخدام',
  'apitoken.never': 'أبدًا',
  'apitoken.revoke': 'إبطال',
  'apitoken.revoked': 'مُبطل',
  'apitoken.secret_title': 'انسخ رمز الوصول الآن',
  'apitoken.secret_warning': 'هذه هي المرة الوحيدة التي يظهر فيها الرمز كاملًا. احفظه في مكان آمن، فلن تتمكن من رؤيته مرة أخرى.',
  'apitoken.copy': 'نسخ',
  'apitoken.copied': 'تم النسخ إلى الحافظة',
  'apitoken.created_toast': 'تم إنشاء رمز الوصول',
  'apitoken.revoked_toast': 'تم إبطال رمز الوصول',
  'apitoken.revoke_confirm': 'هل تريد إبطال هذا الرمز؟ يتوقف أي تكامل يستخدمه عن العمل فورًا.',
  'apitoken.org_title': 'كل رموز الوصول في هذه المؤسسة',
  'apitoken.org_desc': 'رموز الوصول التي أنشأها أي شخص في مساحات عمل هذه المؤسسة، مع اسم من أنشأ كلًّا منها. لا يعمل الرمز إلا ما دام منشئه قادرًا على الوصول إلى مساحة العمل الخاصة به. يمكنك إبطال أي منها هنا، ولاستبدال رمز أنشئ رمزًا جديدًا أعلاه.',
  'apitoken.org_none': 'لا توجد رموز وصول API في هذه المؤسسة بعد.',
  'apitoken.col_workspace': 'مساحة العمل',
  'apitoken.col_created_by': 'أنشأه',
  'apitoken.col_status': 'الحالة',
  'apitoken.status_active': 'نشط',
  'apitoken.status_stopped': 'متوقف',
  'apitoken.status_stopped_hint': 'لم يعد بإمكان منشئ هذا الرمز الوصول إلى مساحة العمل الخاصة به، لذا لم يعد الرمز يعمل.',
  'apitoken.creator_gone': 'حساب محذوف',
  'apitoken.org_revoke_confirm': 'هل تريد إبطال هذا الرمز؟ يتوقف كل ما يستخدمه فورًا.',

  // ---- activity log ---- (rendered as "<person> <verb> <noun>", so verbs are past tense)
  'activity.title': 'سجل النشاط',
  'activity.subtitle': 'سجل تدقيق بكل الإجراءات',
  'activity.load_more': 'تحميل المزيد',
  'activity.empty_title': 'لا يوجد نشاط بعد',
  'activity.empty_desc': 'ستظهر الإجراءات هنا مع استخدامك للنظام.',
  'activity.system': 'النظام',
  'activity.actor_outside_system': 'نظام خارجي',
  'activity.hook_set_up_by': 'خطّاف أعدّه {name}',
  'activity.verb_created': 'أنشأ',
  'activity.verb_updated': 'حدّث',
  'activity.verb_deleted': 'حذف',
  'activity.verb_create_failed': 'حاول إنشاء',
  'activity.verb_update_failed': 'حاول تحديث',
  'activity.verb_delete_failed': 'حاول حذف',
  'activity.not_completed': 'لم يكتمل: رفض الخادم هذا الطلب أو فشل في تنفيذه (الحالة {code})',
  'activity.action_paired_device': 'أقرن جهازًا',
  'activity.action_added_remote_content': 'أضاف محتوى بعيدًا',
  'activity.noun_content': 'محتوى',
  'activity.noun_device': 'جهاز',
  'activity.noun_playlist_assignment': 'تعيين قائمة تشغيل',
  'activity.noun_assignment': 'تعيين',
  'activity.noun_layout': 'تخطيط',
  'activity.noun_widget': 'أداة',
  'activity.noun_schedule': 'جدول',
  'activity.noun_video_wall': 'جدار فيديو',
  'activity.noun_playlist': 'قائمة تشغيل',
  'activity.noun_playlist_item': 'عنصر في قائمة تشغيل',
  'activity.noun_group': 'مجموعة شاشات',
  'activity.noun_member_group': 'مجموعة أعضاء',
  'activity.noun_data_source': 'مصدر بيانات',
  'activity.noun_slide_deck': 'عرض شرائح',
  'activity.noun_kiosk': 'صفحة كشك',
  'activity.noun_workspace': 'مساحة عمل',
  'activity.noun_invite': 'دعوة',
  'activity.noun_automation': 'أتمتة',
  'activity.noun_emergency_alert': 'تنبيه طوارئ',
  'activity.noun_device_pairing': 'إقران جهاز',
  'activity.action_published_playlist': 'نشر قائمة تشغيل',
  'activity.action_raised_emergency': 'أطلق تنبيه طوارئ',
  'activity.action_ended_emergency': 'أنهى تنبيهات الطوارئ',
  'activity.alert_device_offline': 'تنبيه: انقطع اتصال الجهاز',
  'activity.alerts.none': 'لا توجد تنبيهات مفتوحة الآن.',
  'activity.alerts.none_mesh': 'لا توجد تنبيهات مفتوحة الآن، لا هنا ولا على أي خادم متصل.',
  'activity.alerts.check_self': 'تحقق من اتصال هذا الخادم أولًا',
  'activity.alerts.this_server': 'هذا الخادم',
  'activity.alerts.this_server_device': 'هذا الخادم · {device}',
  'activity.alerts.remote_stale': '{node} · آخر حالة معروفة، لا يمكن الوصول إلى ذلك الخادم',
  'activity.alerts.open': 'التنبيهات المفتوحة',
  'activity.recent': 'النشاط الأخير',
  'activity.ev_verb.added': 'أضاف',
  'activity.ev_verb.removed': 'أزال',
  'activity.ev_verb.changed': 'غيّر',
  'activity.ev_verb.cancelled': 'ألغى',
  'activity.ev_verb.rotated': 'جدّد',
  'activity.ev_verb.requested': 'طلب',
  'activity.ev_verb.revoked': 'أبطل',
  'activity.ev_verb.started': 'بدأ',
  'activity.ev_verb.stopped': 'أوقف',
  'activity.ev_verb.ended': 'أنهى',
  'activity.ev_verb.generated': 'ولّد',
  'activity.ev_verb.imported': 'استورد',
  'activity.ev_verb.approved': 'وافق على',
  'activity.ev_verb.rejected': 'رفض',
  'activity.ev_verb.verified': 'تحقق من',
  'activity.ev_verb.renamed': 'أعاد تسمية',
  'activity.ev_verb.linked': 'ربط',
  'activity.ev_verb.enabled': 'فعّل',
  'activity.ev_verb.disabled': 'عطّل',
  'activity.ev_verb.tested': 'اختبر',
  'activity.ev_verb.refreshed': 'حدّث',
  'activity.ev_verb.accepted': 'قبل',
  'activity.ev_verb.installed': 'ثبّت',
  'activity.ev_verb.uninstalled': 'أزال تثبيت',
  'activity.ev_verb.submitted': 'قدّم',
  'activity.ev_verb.withdrawn': 'سحب',
  'activity.ev_verb.published': 'نشر',
  'activity.ev_verb.restored': 'استعاد',
  'activity.ev_verb.sent': 'أرسل',
  'activity.ev_verb.paired': 'أقرن',
  'activity.ev_verb.moved': 'نقل',
  'activity.area.data_source': 'مصدر بيانات',
  'activity.area.playlist': 'قائمة تشغيل',
  'activity.area.slide_deck': 'عرض شرائح',
  'activity.area.alert_channel': 'قناة تنبيه',
  'activity.area.cap_feed': 'خلاصة طوارئ',
  'activity.area.member_group': 'مجموعة أعضاء',
  'activity.area.experiment': 'تجربة',
  'activity.area.room': 'غرفة',
  'activity.area.queue': 'طابور انتظار',
  'activity.area.curbside': 'الاستلام من السيارة',
  'activity.area.request_form': 'نموذج طلب',
  'activity.area.request': 'طلب محتوى',
  'activity.area.social_feed': 'خلاصة تواصل اجتماعي',
  'activity.area.social_connection': 'حساب تواصل اجتماعي',
  'activity.area.bi_connection': 'اتصال BI',
  'activity.area.cloud_folder': 'مجلد سحابي',
  'activity.area.site_cache': 'جهاز تخزين مؤقت',
  'activity.area.storage_profile': 'ملف تعريف تخزين',
  'activity.area.scim_token': 'رمز وصول SCIM',
  'activity.area.invite': 'دعوة',
  'activity.area.member': 'عضو',
  'activity.area.member_role': 'دور عضو',
  'activity.area.wifi_network': 'شبكة Wi-Fi',
  'activity.area.zone_override': 'تجاوز منطقة',
  'activity.area.passkey': 'مفتاح مرور',
  'activity.area.password': 'كلمة مرور',
  'activity.area.email': 'عنوان بريد إلكتروني',
  'activity.area.plugin': 'إضافة برمجية',
  'activity.area.brand_kit': 'حزمة هوية بصرية',
  'activity.area.user': 'مستخدم',
  'activity.area.sessions': 'جلسات تسجيل الدخول',
  'activity.area.hook': 'خطّاف أتمتة',
  'activity.area.templates': 'قوالب',
  'activity.area.workspace': 'مساحة عمل',
  'activity.ev.auth_login_success': 'سجّل الدخول',
  'activity.ev.auth_login_failed': 'فشل في تسجيل الدخول',
  'activity.ev.auth_login_locked': 'مُنع من الدخول مؤقتًا بعد محاولات كثيرة',
  'activity.ev.auth_passkey_login': 'سجّل الدخول بمفتاح مرور',
  'activity.ev.auth_registered': 'أنشأ حسابًا',
  'activity.ev.accessibility_screen_updated': 'غيّر إعدادات إمكانية الوصول لشاشة',
  'activity.ev.accessibility_settings_updated': 'غيّر إعدادات إمكانية الوصول',
  'activity.ev.account_self_deleted': 'حذف حسابه',
  'activity.ev.admin_add_user_workspace': 'أضاف مستخدمًا إلى مساحة عمل',
  'activity.ev.admin_cpu_profile': 'سجّل ملف أداء المعالج',
  'activity.ev.admin_create_org': 'أنشأ مؤسسة',
  'activity.ev.admin_create_plan': 'أنشأ خطة',
  'activity.ev.admin_delete_org': 'حذف مؤسسة',
  'activity.ev.admin_org_talk': 'غيّر إعداد التحدث الصوتي لمؤسسة',
  'activity.ev.admin_remove_user_workspace': 'أزال مستخدمًا من مساحة عمل',
  'activity.ev.admin_retry_image_as_video': 'أعاد إدراج صور للتحويل إلى فيديو',
  'activity.ev.admin_set_platform_branding': 'غيّر الهوية البصرية للمنصة',
  'activity.ev.admin_set_screen_share_presenters': 'غيّر من يحق لهم مشاركة شاشاتهم',
  'activity.ev.admin_set_status_debug': 'غيّر إعداد تصحيح أخطاء الحالة',
  'activity.ev.admin_set_telemetry': 'غيّر إعداد القياس عن بُعد',
  'activity.ev.admin_set_user_workspace': 'غيّر مساحة عمل مستخدم',
  'activity.ev.admin_set_user_workspace_role': 'غيّر دور مستخدم في مساحة عمل',
  'activity.ev.admin_set_video_variants': 'غيّر إعدادات نسخ الفيديو',
  'activity.ev.admin_trigger_update': 'بدأ تحديث الخادم',
  'activity.ev.admin_update_plan': 'غيّر خطة',
  'activity.ev.ai_policy': 'غيّر سياسة الذكاء الاصطناعي',
  'activity.ev.ai_private_host_allow': 'سمح بخادم ذكاء اصطناعي خاص',
  'activity.ev.ai_private_host_remove': 'أزال خادم ذكاء اصطناعي خاصًا',
  'activity.ev.ai_private_settings': 'غيّر إعدادات الذكاء الاصطناعي الخاص',
  'activity.ev.ai_screen_language': 'غيّر لغة شاشة',
  'activity.ev.ai_starter_set': 'أنشأ مجموعة بداية بالذكاء الاصطناعي',
  'activity.ev.ai_translate': 'ترجم عرض شرائح بالذكاء الاصطناعي',
  'activity.ev.ai_translation_approve': 'وافق على ترجمة',
  'activity.ev.ai_translation_delete': 'حذف ترجمة',
  'activity.ev.ai_translation_edit': 'عدّل ترجمة',
  'activity.ev.ai_background_generated': 'ولّد خلفية بالذكاء الاصطناعي',
  'activity.ev.ai_credits_admin_adjust': 'عدّل رصيد الذكاء الاصطناعي',
  'activity.ev.ai_generate_design': 'ولّد تصميمًا بالذكاء الاصطناعي',
  'activity.ev.ai_generate_slide': 'ولّد شريحة بالذكاء الاصطناعي',
  'activity.ev.ai_refine_slide': "غيّر شريحة باستخدام الذكاء الاصطناعي",
  'activity.ev.ai_hosted_image': 'ولّد صورة بالذكاء الاصطناعي',
  'activity.ev.ai_job_cancelled': 'ألغى مهمة ذكاء اصطناعي',
  'activity.ev.ai_layered_generated': 'ولّد تصميمًا متعدد الطبقات بالذكاء الاصطناعي',
  'activity.ev.ai_settings_update': 'غيّر إعدادات الذكاء الاصطناعي',
  'activity.ev.alert_device_offline': 'انقطع اتصال الشاشة (أُرسل تنبيه)',
  'activity.ev.approval_reviewers_changed': 'غيّر المراجعين',
  'activity.ev.approval_no_reviewer': 'ترك الموافقة بلا مراجع',
  'activity.ev.approval_submitted': 'قدّم للمراجعة',
  'activity.ev.approval_withdrawn': 'سحب طلب مراجعة',
  'activity.ev.audience_settings_updated': 'غيّر إعدادات الجمهور',
  'activity.ev.auth_email_change_cancelled': 'ألغى تغيير عنوان البريد الإلكتروني',
  'activity.ev.auth_email_change_requested': 'طلب تغيير عنوان بريده الإلكتروني',
  'activity.ev.auth_federated_account_reclaimed': 'استعاد حساب تسجيل دخول موحّد',
  'activity.ev.auth_passkey_counter_regression': 'استخدم مفتاح مرور تراجع عدّاده',
  'activity.ev.auth_password_reset_completed': 'أعاد تعيين كلمة مروره',
  'activity.ev.auth_password_reset_requested': 'طلب إعادة تعيين كلمة المرور',
  'activity.ev.auth_sso_linked': 'ربط تسجيل الدخول الموحّد',
  'activity.ev.auth_sso_unlinked': 'ألغى ربط تسجيل الدخول الموحّد',
  'activity.ev.auth_totp_disabled': 'عطّل التحقق بخطوتين',
  'activity.ev.auth_totp_enabled': 'فعّل التحقق بخطوتين',
  'activity.ev.auth_totp_recovery_codes_regenerated': 'أنشأ رموز استرداد جديدة للتحقق بخطوتين',
  'activity.ev.automation_emergency_ended': 'أنهى تنبيهات الطوارئ',
  'activity.ev.automation_emergency_raised': 'أطلق تنبيه طوارئ',
  'activity.ev.automation_hook_called': 'تم استدعاء الخطّاف',
  'activity.ev.automation_subscribed': 'سجّل اشتراك أتمتة',
  'activity.ev.automation_unsubscribed': 'ألغى اشتراك أتمتة',
  'activity.ev.automation_zapier_action': 'نفّذ إجراء Zapier',
  'activity.ev.canva_integration_removed': 'أزال اتصال Canva',
  'activity.ev.canva_integration_saved': 'حفظ اتصال Canva',
  'activity.ev.captions_edited': 'عدّل الترجمة النصية',
  'activity.ev.captions_generated': 'ولّد ترجمة نصية',
  'activity.ev.captions_requested': 'طلب ترجمة نصية',
  'activity.ev.cleanup_stale_accounts': 'أزال حسابات غير مستخدمة',
  'activity.ev.cleanup_stale_accounts_warned': 'أنذر حسابات غير مستخدمة قبل إزالتها',
  'activity.ev.content_onvif_added': 'أضاف كاميرا ONVIF',
  'activity.ev.content_onvif_refreshed': 'حدّث كاميرا ONVIF',
  'activity.ev.corporate_denied': 'رفض المقر الرئيسي طلبه',
  'activity.ev.corporate_device_control': 'تحكّم في شاشة بصفة المقر الرئيسي',
  'activity.ev.corporate_emergency_expire': 'انتهى تنبيه الطوارئ الصادر عن المقر الرئيسي',
  'activity.ev.corporate_fill_create': 'أنشأ محتوى تعبئة من المقر الرئيسي',
  'activity.ev.corporate_fill_delete': 'حذف محتوى تعبئة من المقر الرئيسي',
  'activity.ev.corporate_mandate_store_notice': 'أرسل إلى الفروع إشعارًا من المقر الرئيسي',
  'activity.ev.corporate_store_triggers_limited': 'قيّد المشغّلات الشرطية للفروع',
  'activity.ev.device_import_adopted': 'وصّل مشغّلًا بشاشة مستوردة',
  'activity.ev.device_mirror_created': 'أنشأ نسخة مطابقة لشاشة',
  'activity.ev.device_mirror_removed': 'أزال نسخة مطابقة لشاشة',
  'activity.ev.device_move_workspace': 'نقل شاشة إلى مساحة عمل أخرى',
  'activity.ev.device_move_workspace_triggers_left': 'نقل شاشة وترك مشغّلاتها الشرطية',
  'activity.ev.device_h264_copies': 'غيّر إعداد نسخ H.264 لشاشة',
  'activity.ev.device_webview2': 'غيّر محرك الويب لشاشة (WebView2)',
  'activity.ev.device_replaced': 'استبدل شاشة غير متصلة بمشغّل جديد',
  'activity.ev.device_enrolled': 'أضاف شاشة بمفتاح تسجيل',
  'activity.ev.email_alerts_unsubscribed': 'ألغى الاشتراك في تنبيهات البريد',
  'activity.ev.energy_group_watts_set': 'حدد استهلاك الطاقة لمجموعة',
  'activity.ev.energy_screen_watts_set': 'حدد استهلاك الطاقة لشاشة',
  'activity.ev.energy_settings_updated': 'غيّر إعدادات الطاقة',
  'activity.ev.enrollment_key_created': 'أنشأ مفتاح تسجيل',
  'activity.ev.enrollment_key_revoked': 'أبطل مفتاح تسجيل',
  'activity.ev.enrollment_refused': 'رُفض مفتاح تسجيل استخدمه',
  'activity.ev.experiment_csv_uploaded': 'رفع بيانات تجربة',
  'activity.ev.experiment_rolled_out': 'عمّم النسخة الفائزة في تجربة',
  'activity.ev.experiment_sales_imported': 'استورد مبيعات تجربة',
  'activity.ev.freshness_digest_unsubscribed': 'ألغى الاشتراك في ملخص حداثة المحتوى',
  'activity.ev.freshness_settings_updated': 'غيّر إعدادات حداثة المحتوى',
  'activity.ev.freshness_snoozed': 'أجّل تحذير حداثة محتوى',
  'activity.ev.freshness_unsnoozed': 'أنهى تأجيل تحذير حداثة محتوى',
  'activity.ev.history_restored': 'استعاد إصدارًا سابقًا',
  'activity.ev.lan_fence_refused': 'رفض سياج الشبكة طلبًا',
  'activity.ev.member_group_scope_changed': 'غيّر نطاق وصول مجموعة أعضاء',
  'activity.ev.migration_cancelled': 'ألغى عملية ترحيل',
  'activity.ev.migration_connect': 'وصّل مصدر ترحيل',
  'activity.ev.migration_done': 'اكتمل الترحيل',
  'activity.ev.migration_run': 'نفّذ عملية ترحيل',
  'activity.ev.migration_screen_linked': 'ربط شاشة مرحّلة',
  'activity.ev.migration_started': 'بدأ عملية ترحيل',
  'activity.ev.org_live_field_patch_setting_changed': 'غيّر إعداد التحديث الحي للحقول',
  'activity.ev.org_member_email_changed': 'غيّر عنوان البريد الإلكتروني لعضو',
  'activity.ev.org_member_left': 'غادر المؤسسة',
  'activity.ev.org_ownership_transferred': 'نقل ملكية المؤسسة',
  'activity.ev.org_pdf_resolution_setting_changed': 'غيّر إعداد دقة PDF',
  'activity.ev.org_renamed': 'أعاد تسمية المؤسسة',
  'activity.ev.org_sso_created': 'أضاف مزوّد تسجيل دخول موحّد',
  'activity.ev.org_sso_deleted': 'حذف مزوّد تسجيل دخول موحّد',
  'activity.ev.org_sso_domain_lapsed': 'انتهى التحقق من نطاق تسجيل الدخول الموحّد',
  'activity.ev.org_sso_domain_verified': 'تحقق من نطاق لتسجيل الدخول الموحّد',
  'activity.ev.org_sso_joined': 'انضم عبر تسجيل الدخول الموحّد',
  'activity.ev.org_sso_ldap_tested': 'اختبر دليل LDAP',
  'activity.ev.org_sso_only_enabled': 'قصر الدخول على تسجيل الدخول الموحّد',
  'activity.ev.org_sso_only_removal_requested': 'طلب إلغاء قصر الدخول على تسجيل الدخول الموحّد',
  'activity.ev.org_sso_refused_removed': 'أزال حساب تسجيل دخول موحّد مرفوضًا',
  'activity.ev.org_sso_updated': 'غيّر مزوّد تسجيل دخول موحّد',
  'activity.ev.org_token_revoked': 'أبطل رمز وصول API للمؤسسة',
  'activity.ev.org_widget_sandbox_isolation_setting_changed': 'غيّر إعداد عزل الأدوات',
  'activity.ev.os_finding_snoozed': 'أجّل ملاحظة على تحديث نظام التشغيل',
  'activity.ev.os_risk_accepted': 'قبل مخاطر تحديث نظام التشغيل',
  'activity.ev.os_risk_settings': 'غيّر إعدادات مخاطر تحديث نظام التشغيل',
  'activity.ev.os_snooze_ended': 'أنهى تأجيل تحديث نظام التشغيل',
  'activity.ev.ota_rollout_halted': 'أوقف طرح تحديث للتطبيق',
  'activity.ev.password_reset_for_user': 'أعاد تعيين كلمة مرور مستخدم',
  'activity.ev.platform_role_changed': 'غيّر دورًا على مستوى المنصة',
  'activity.ev.playlist_admin_lock_changed': 'غيّر قفل المسؤول لقائمة تشغيل',
  'activity.ev.playlist_layout_changed': 'غيّر تخطيط قائمة تشغيل',
  'activity.ev.playlist_layout_item_added': 'أضاف عنصرًا إلى تخطيط قائمة تشغيل',
  'activity.ev.plugin_pin': 'ثبّت إضافة برمجية على إصدار محدد',
  'activity.ev.plugin_settings': 'غيّر إعدادات إضافة برمجية',
  'activity.ev.plugin_unpin': 'ألغى تقييد إصدار إضافة برمجية',
  'activity.ev.request_form_link_rotated': 'جدّد رابط نموذج طلب',
  'activity.ev.room_booked': 'حجز غرفة',
  'activity.ev.room_checked_in': 'سجّل حضوره في غرفة',
  'activity.ev.room_released': 'أُلغي حجز الغرفة',
  'activity.ev.scim_default_access_changed': 'غيّر الوصول الافتراضي لـ SCIM',
  'activity.ev.scim_mapping_removed': 'أزال ربط مجموعة SCIM',
  'activity.ev.scim_mapping_set': 'حدد ربط مجموعة SCIM',
  'activity.ev.screen_share_guest_toggle': 'غيّر إعداد مشاركة الشاشة للضيوف',
  'activity.ev.screen_share_multi_toggle': 'غيّر إعداد مشاركة عدة شاشات معًا',
  'activity.ev.screen_share_presenter_remove': 'أزال مقدّمًا',
  'activity.ev.screen_share_spotlight': 'سلّط الضوء على مقدّم',
  'activity.ev.screen_share_stop': 'أوقف مشاركة شاشة',
  'activity.ev.screen_share_workspace_toggle': 'غيّر إعداد مشاركة الشاشة لمساحة العمل',
  'activity.ev.screen_verification_settings': 'غيّر إعدادات التحقق من الشاشات',
  'activity.ev.sign_create': 'أنشأ لافتة',
  'activity.ev.site_cache_assign': 'عيّن شاشات لجهاز تخزين مؤقت',
  'activity.ev.site_cache_rotate_token': 'جدّد رمز وصول جهاز تخزين مؤقت',
  'activity.ev.stock_media_added': 'أضاف وسائط جاهزة',
  'activity.ev.stt_settings_updated': 'غيّر إعدادات تحويل الكلام إلى نص',
  'activity.ev.support_login': 'سجّل الدخول بصفة الدعم الفني',
  'activity.ev.support_login_failed': 'فشل دخول الدعم الفني',
  'activity.ev.support_request_cancelled': 'ألغى طلب وصول للدعم الفني',
  'activity.ev.support_request_created': 'طلب وصولًا للدعم الفني',
  'activity.ev.support_session_revoked': 'أنهى جلسة دعم فني',
  'activity.ev.support_token_issued': 'أصدر بيانات دخول للدعم الفني',
  'activity.ev.trust_export_instance_downloaded': 'نزّل ملف تصدير الخادم',
  'activity.ev.trust_export_instance_requested': 'طلب تصدير بيانات الخادم',
  'activity.ev.trust_import_cancelled': 'ألغى عملية استيراد',
  'activity.ev.trust_import_done': 'اكتمل الاستيراد',
  'activity.ev.trust_import_failed': 'فشل الاستيراد',
  'activity.ev.trust_import_handover_downloaded': 'نزّل ملف تسليم الاستيراد',
  'activity.ev.trust_import_invites_sent': 'أرسل دعوات خاصة بعملية استيراد',
  'activity.ev.trust_import_partial_deleted': 'حذف استيرادًا جزئيًا',
  'activity.ev.trust_import_password_link': 'أنشأ رابط كلمة مرور لمستخدم مستورد',
  'activity.ev.trust_import_restore_started': 'بدأ استعادة استيراد',
  'activity.ev.trust_import_screen_paired': 'أقرن شاشة مستوردة',
  'activity.ev.trust_import_started': 'بدأ عملية استيراد',
  'activity.ev.trust_org_deleted': 'حُذفت المؤسسة',
  'activity.ev.trust_org_deletion_cancelled': 'ألغى حذف المؤسسة',
  'activity.ev.trust_org_deletion_scheduled': 'حدد موعدًا لحذف المؤسسة',
  'activity.ev.trust_public_page': 'غيّر صفحة الثقة العامة',
  'activity.ev.trust_screens_handed_over': 'سلّم شاشات إلى خادم آخر',
  'activity.ev.workspace_command': 'أرسل أمرًا إلى كل شاشات مساحة عمل',
  'activity.ev.workspace_lan_fence_changed': 'غيّر سياج الشبكة لمساحة العمل',
  'activity.ev.workspace_os_update_policy': 'غيّر سياسة تحديث نظام التشغيل',
  'activity.ev.zone_override_cleared': 'ألغى تجاوز منطقة',

  // ---- device page, library, reports and other single strings ----
  'library.delete.impact_single': 'هذا الملف قيد الاستخدام. يؤدي حذفه إلى إزالته من كل قائمة تشغيل وجدار وجدول يستخدمه:',
  'library.delete.impact_one': 'أحدها قيد الاستخدام. يؤدي حذفه إلى إزالته من كل قائمة تشغيل وجدار وجدول يستخدمه:',
  'library.delete.impact_two': 'اثنان منها قيد الاستخدام. يؤدي حذفهما إلى إزالتهما من كل قائمة تشغيل وجدار وجدول يستخدمهما:',
  'library.delete.impact_other': '{count} منها قيد الاستخدام. يؤدي حذفها إلى إزالتها من كل قائمة تشغيل وجدار وجدول يستخدمها:',
  'device.playlist_picker.with_count_one': '{name} (عنصر واحد)',
  'device.playlist_picker.with_count_two': '{name} (عنصران)',
  'device.playlist_picker.with_count_few': '{name} ({n} عناصر)',
  'device.playlist_picker.with_count_many': '{name} ({n} عنصرًا)',
  'device.playlist_picker.with_count_other': '{name} ({n} عنصر)',
  'device.playlist_picker.with_auto_one': '{name} (تلقائية، عنصر واحد)',
  'device.playlist_picker.with_auto_two': '{name} (تلقائية، عنصران)',
  'device.playlist_picker.with_auto_few': '{name} (تلقائية، {n} عناصر)',
  'device.playlist_picker.with_auto_many': '{name} (تلقائية، {n} عنصرًا)',
  'device.playlist_picker.with_auto_other': '{name} (تلقائية، {n} عنصر)',
  'device.copy.toast_one': 'تم نسخ عنصر واحد إلى {device}',
  'device.copy.toast_two': 'تم نسخ عنصرين إلى {device}',
  'device.copy.toast_few': 'تم نسخ {n} عناصر إلى {device}',
  'device.copy.toast_many': 'تم نسخ {n} عنصرًا إلى {device}',
  'device.copy.toast_other': 'تم نسخ {n} عنصر إلى {device}',
  'device.info.humidity': 'الرطوبة',
  'device.info.humidity_value': 'رطوبة نسبية {n}%',
  'device.ctl.update_firmware': 'تحديث البرنامج الثابت',
  'device.toast.fw_queued': 'أُدرج البرنامج الثابت {version} في الانتظار. تثبّته الشاشة عند اتصالها التالي.',
  'device.toast.fw_queued_unverified': 'أُدرج البرنامج الثابت {version} الخاص بـ "{preset}" في الانتظار. لا تُبلغ هذه الشاشة عن طراز لوحتها، لذا ستحصل على البرنامج المناسب لملف تعريفها: تأكد من أن ملف التعريف يطابق العتاد قبل اتصالها التالي.',
  'device.toast.fw_no_firmware': 'لا يتوفر تحديث للبرنامج الثابت لهذه الشاشة. التحديثات عبر الشبكة مخصصة لشاشات Seeed reTerminal فقط.',
  'device.toast.fw_board_mismatch': 'تُبلغ هذه الشاشة عن لوحة مختلفة عن ملف تعريفها. صحّح ملف تعريف الشاشة قبل تحديث البرنامج الثابت.',
  'device.embedded.logs_title': 'سجلات التشخيص',
  'device.embedded.logs_hint': 'مخزن السجلات في ذاكرة الشاشة، ويُرفع عند طلبك أو بعد تكرار فشل المزامنة.',
  'device.embedded.logs_request': 'طلب سجلات التشخيص',
  'device.embedded.logs_copy': 'نسخ',
  'device.embedded.logs_none': 'لم تُرفع سجلات تشخيص بعد.',
  'device.embedded.logs_none_hint': 'لم تُرفع سجلات تشخيص بعد. انقر على "طلب سجلات التشخيص" لتطلبها من الشاشة عند اتصالها التالي.',
  'device.embedded.logs_empty_buffer': 'لا توجد إدخالات مسجلة في الذاكرة.',
  'device.embedded.logs_meta_uploaded': 'آخر رفع: {time}',
  'device.embedded.logs_meta_version': 'الإصدار: {version}',
  'device.embedded.logs_meta_battery': 'البطارية: {n}%',
  'device.embedded.logs_meta_rssi': 'قوة الإشارة (RSSI): {n} dBm',
  'device.embedded.logs_meta_entries': 'الإدخالات: {n}',
  'device.embedded.logs_received': 'تم استلام سجلات التشخيص (عدد الإدخالات: {n})',
  'device.embedded.logs_requested': 'تم طلب سجلات التشخيص. ترسلها الشاشة عند اتصالها التالي.',
  'device.embedded.logs_request_failed': 'فشل الطلب: {reason}',
  'device.embedded.logs_nothing_to_copy': 'لا توجد سجلات لنسخها',
  'device.embedded.logs_copied': 'تم نسخ سجلات التشخيص إلى الحافظة',
  'device.embedded.logs_copy_failed': 'تعذّر النسخ إلى الحافظة',
  'schedule.group_devices_count_one': 'جهاز واحد',
  'schedule.group_devices_count_two': 'جهازان',
  'schedule.group_devices_count_few': '{n} أجهزة',
  'schedule.group_devices_count_many': '{n} جهازًا',
  'schedule.group_devices_count_other': '{n} جهاز',
  'wall.grid_summary_one': 'شبكة {cols}x{rows} • جهاز واحد',
  'wall.grid_summary_two': 'شبكة {cols}x{rows} • جهازان',
  'wall.grid_summary_few': 'شبكة {cols}x{rows} • {n} أجهزة',
  'wall.grid_summary_many': 'شبكة {cols}x{rows} • {n} جهازًا',
  'wall.grid_summary_other': 'شبكة {cols}x{rows} • {n} جهاز',
  'api.err.area_read_only_named': 'صلاحيتك في "{area}" للعرض فقط، لذا لم يُحفظ هذا التغيير. اسأل مسؤول مساحة العمل إن كنت بحاجة إلى تغييره.',
  'changes_home.title': 'طلب أحد المراجعين تعديلات ({n})',
  'changes_home.by': 'طلب {name}: "{comment}"',
  'changes_home.untitled': 'عنصر بلا عنوان',
  'changes_home.more': '{n} أخرى في المراجعات',
  'alerts.intro': 'أبلغ فريقك عندما ينقطع اتصال شاشة أو تظهر عليها مشكلة (شاشة سوداء، أو متجمدة، أو محتوى خاطئ، أو مطفأة)، ومرة أخرى عندما تعود إلى العمل. ترسل كل قناة رسالة واحدة لكل حادثة.',
  'creq.reject_title': 'رفض الطلب',
  'creq.form.target_no_playlist': '{name} (لا توجد قائمة تشغيل بعد)',
  'translate.screen_head_office': 'تعرض هذه الشاشة الآن قائمة تشغيل المقر الرئيسي، وتُعرض كما نُشرت: لا تنطبق اللغة إلا على قوائم التشغيل الخاصة بمساحة العمل هذه.',
  'migrate.how.magicinfo': "تعرض واجهة MagicINFO البرمجية محتواك وقوائم تشغيلك، لكنها لا توثّق أي طريقة لتنزيل الملفات، لذا ستصل قائمة التشغيل فارغة. يمكنك الإبقاء على شاشات Samsung: افتح عنوان مشغّل ScreenTinker (…/player) في تطبيق Web Browser على الشاشة. أما URL Launcher (Custom App) فليس متصفحًا، بل يثبّت تطبيقًا موقّعًا فقط. انسخ ملفات الوسائط من MagicINFO واستخدم استيراد zip: مجلد لكل قائمة تشغيل، أو ملف playlists.csv.",
  'migrate.ph_pair_title': 'إقران "{name}"',
  'emergency_now.live_org_one': "تنبيه طوارئ نشط على شاشة واحدة ضمن {workspaces} من مساحات العمل",
  'emergency_now.live_org_two': "تنبيه طوارئ نشط على شاشتين ضمن {workspaces} من مساحات العمل",
  'emergency_now.live_org_few': "تنبيه طوارئ نشط على {n} شاشات ضمن {workspaces} من مساحات العمل",
  'emergency_now.live_org_other': "تنبيه طوارئ نشط على {n} شاشة ضمن {workspaces} من مساحات العمل",
  'report.wall_follower': "جزء من جدار الفيديو «{wall}»: تُحسب مرات عرضه مرة واحدة، على الشاشة القائدة {leader}",
  'report.export_failed': 'تعذّر التصدير: {error}',
  'report.uptime.title': 'مدة تشغيل الشاشات حسب العميل',
  'report.uptime.last_days': 'آخر {n} من الأيام',
  'report.uptime.load_failed': 'تعذّر التحميل: {error}',
  'report.uptime.truncated': 'تظهر أطول 50 من أصل {n}. يحتوي ملف CSV عليها جميعًا.',

  // ---- slide editor: library, inspector, motion, condition ----
  // Arrows here show where the element moves on the screen, so they are NOT mirrored.
  'slides.lib.all': 'كل العروض',
  'slides.lib.views_note': 'المضافة حديثًا: آخر {days} من الأيام.',
  'slides.lib.search_label': 'البحث في العروض',
  'slides.lib.search_placeholder': 'البحث في العروض بالاسم',
  'slides.lib.filter_status': 'الحالة',
  'slides.lib.status_all': 'المنشورة وغير المنشورة',
  'slides.lib.status_published': 'منشور',
  'slides.lib.status_unpublished': 'لم يُنشر بعد',
  'slides.lib.sort_slides': 'الأكثر شرائح',
  'slides.motion.exit': 'الخروج',
  'slides.motion.exit_fade': 'تلاشٍ',
  'slides.motion.exit_slide_l': 'انزلاق للخارج ←',
  'slides.motion.exit_slide_r': 'انزلاق للخارج →',
  'slides.motion.exit_rise': 'خروج إلى الأعلى',
  'slides.motion.exit_drop': 'خروج إلى الأسفل',
  'slides.motion.exit_zoom': 'تصغير للخارج',
  'slides.motion.exit_wipe': 'مسح للخارج',
  'slides.motion.exit_none_note': 'يبقى هذا العنصر حتى تُستبدل الشريحة.',
  'slides.motion.exit_lead': 'يختفي قبل النهاية بـ',
  'slides.motion.exit_note': 'يُحسب التوقيت من نهاية الشريحة، فيتبع أي تغيير في مدتها داخل قائمة التشغيل.',
  'slides.motion.exit_overrun': 'تحتاج حركات الدخول والخروج إلى {sec} ث، ويتم تخطي أي خروج لا يتسع له الوقت.',
  'slides.props.fill': 'التعبئة',
  'slides.props.fill_solid': 'لون واحد',
  'slides.props.fill_linear': 'خطي',
  'slides.props.fill_radial': 'شعاعي',
  'slides.props.start_colour': 'لون البداية',
  'slides.props.end_colour': 'لون النهاية',
  'slides.props.start_opacity': 'عتامة البداية',
  'slides.props.end_opacity': 'عتامة النهاية',
  'slides.props.angle': 'الزاوية',
  'slides.props.fill_note': 'اضبط عتامة أحد الطرفين على 0 لتتلاشى اللوحة فوق ما خلفها.',
  'slides.props.format': 'التنسيق',
  'slides.props.time_zone': 'المنطقة الزمنية',
  'slides.props.language': 'اللغة',
  'slides.props.panel_own': 'الخاصة بالشاشة',
  'slides.props.clock_note': 'اترك الحقلين فارغين لاتباع الشاشة. تُكتب المنطقة باسم IANA، مثل Europe/London أو America/Chicago، وهكذا تعرض ساعة مكتب آخر في الردهة.',
  'slides.props.counts_down_to': 'العد التنازلي إلى',
  'slides.props.countdown_lang_default': 'الإنجليزية (3d 4h 5m)',
  'slides.props.then_shows': 'ثم يعرض',
  'slides.props.countdown_note': 'تحل الرسالة محل العدّاد بمجرد حلول الموعد، فتظل الشريحة صالحة دون أن يعدّلها أحد في ذلك الصباح.',
  'slides.props.words': 'الكلمات',
  'slides.props.lettering_note': 'هذه الكلمات هي المرجع: تبقى قابلة للتعديل، وتقرؤها قارئات الشاشة، وهي ما يُطلب عند إعادة التوليد.',
  'slides.props.lettering_warn': 'لن تتغير الصورة حتى تولّدها مرة أخرى.',
  'slides.props.lettering_check': 'تأكد من أن الرسم يكتبها بشكل صحيح.',
  'slides.props.fit': 'الملاءمة',
  'slides.props.fit_cover': 'ملء المربع (مع القص)',
  'slides.props.fit_contain_image': 'الاحتواء داخل المربع (الصورة كاملة)',
  'slides.props.fit_contain_video': 'الاحتواء داخل المربع (الفيديو كاملًا)',
  'slides.props.fit_inside': 'الاحتواء داخل المربع',
  'slides.props.image_note': 'اختر من مكتبة المحتوى، إذ تحفظ الشريحة مرجعًا لا نسخة. استخدم {fit} للصور المفرّغة ذات الشفافية، لأن ملء المربع يقصّها ويقطع العنصر نفسه.',
  'slides.props.video_note': 'يُعرض بلا صوت وبشكل متكرر. فيديوهان كحد أقصى لكل شريحة، بما في ذلك فيديو الخلفية، ويظهر الثالث مربعًا فارغًا. يعرض Roku إطارًا ثابتًا.',
  'slides.props.decorative': 'عنصر زخرفي بلا نص.',
  'slides.props.forward': '↑ إلى الأمام',
  'slides.props.delete': 'حذف',
  'slides.props.position_size': 'الموضع والحجم',
  'slides.props.width': 'العرض',
  'slides.props.height': 'الارتفاع',
  'slides.props.in_unit': '{label} بوحدة {unit}',
  'slides.props.type': 'النص',
  'slides.props.font': 'الخط',
  'slides.props.upload_font': 'رفع خط…',
  'slides.props.size': 'الحجم',
  'slides.props.uploaded_font_note': 'للخط المرفوع وزن واحد. ارفع الخط العريض على حدة لاستخدام الاثنين.',
  'slides.props.weight': 'الوزن',
  'slides.props.align': 'المحاذاة',
  'slides.props.align_left': 'يسار',
  'slides.props.align_center': 'وسط',
  'slides.props.align_right': 'يمين',
  'slides.props.appearance': 'المظهر',
  'slides.props.colour': 'اللون',
  'slides.props.corner': 'استدارة الزوايا',
  'slides.props.opacity': 'العتامة',
  'slides.props.sizes_note': 'الأحجام نسبية إلى الشاشة، فتبدو الشريحة نفسها على شاشة 720p وشاشة 4K.',
  'slides.props.uploading': 'جارٍ الرفع…',
  'slides.props.font_licence_prompt': 'ما مصدر ترخيص هذا الخط؟\n\nتنزّل كل شاشة تعرض شريحة تستخدمه الملف من هذا الخادم، لذا من المفيد تسجيل ما يحق لك فعله به.',
  'slides.props.font_added': 'تمت إضافة {name}',
  'slides.props.font_upload_failed': 'تعذّر رفع هذا الخط',
  'slides.props.qr_level_l': 'L – الأصغر',
  'slides.props.qr_level_m': 'M – عادي',
  'slides.props.qr_level_q': 'Q – متسامح مع التلف',
  'slides.props.qr_level_h': 'H – الأكثر تسامحًا مع التلف',
  'slides.motion.entrance': 'الدخول',
  'slides.motion.effect': 'التأثير',
  'slides.motion.anim_none': 'بلا',
  'slides.motion.anim_fade': 'ظهور تدريجي',
  'slides.motion.anim_slide_l': 'انزلاق للداخل ←',
  'slides.motion.anim_slide_r': 'انزلاق للداخل →',
  'slides.motion.anim_rise': 'صعود',
  'slides.motion.anim_drop': 'هبوط',
  'slides.motion.anim_zoom': 'تكبير',
  'slides.motion.anim_wipe': 'مسح',
  'slides.motion.none_note': 'يكون هذا العنصر موجودًا منذ الإطار الأول.',
  'slides.motion.delay': 'التأخير',
  'slides.motion.duration': 'المدة',
  'slides.motion.easing': 'تدرّج السرعة',
  'slides.motion.ease_out': 'تباطؤ في النهاية',
  'slides.motion.ease_soft': 'ناعم',
  'slides.motion.ease_linear': 'ثابت',
  'slides.motion.ease_in': 'تسارع في البداية',
  'slides.motion.fly_l': "طيران ←",
  'slides.motion.fly_r': "طيران →",
  'slides.motion.fly_u': "طيران ↑",
  'slides.motion.fly_d': "طيران ↓",
  'slides.motion.cross_r': "عبور كامل →",
  'slides.motion.cross_l': "عبور كامل ←",
  'slides.motion.spin': "دوران",
  'slides.motion.flip': "قلب",
  'slides.motion.pop': "ظهور مفاجئ",
  'slides.motion.iris': "دائرة",
  'slides.motion.sweep': "من الزاوية",
  'slides.motion.ease_swoosh': "اندفاع",
  'slides.motion.ease_overshoot': "ارتداد",
  'slides.motion.text_fx': "النص",
  'slides.motion.text_whole': "دفعة واحدة",
  'slides.motion.text_letters': "حرفًا حرفًا",
  'slides.motion.text_words': "كلمة كلمة",
  'slides.motion.text_count': "عدّ الأرقام تصاعديًا",
  'slides.motion.text_wheel': "قائمة متحركة",
  'slides.motion.text_needs_entrance': "اختر دخولًا من الأعلى: كل حرف أو كلمة ستقوم بتلك الحركة.",
  'slides.motion.drift': "حركة الكاميرا",
  'slides.motion.drift_in': "تكبير بطيء",
  'slides.motion.drift_out': "تصغير بطيء",
  'slides.motion.drift_left': "انزلاق إلى اليسار",
  'slides.motion.drift_right': "انزلاق إلى اليمين",
  'slides.motion.timing': 'التوقيت',
  'slides.motion.lands_at': 'يستقر هذا العنصر عند {time}.',
  'slides.motion.from_start': 'هذا العنصر موجود منذ البداية.',
  'slides.motion.replaced_at': 'تُستبدل الشريحة عند {dwell}.',
  'slides.motion.replaced_settled': 'تُستبدل الشريحة عند {dwell}، ويستقر كل شيء بحلول {settle}.',
  'slides.motion.overrun_one': 'عنصر واحد لا يكتمل أبدًا. زد مدة العرض من علامة تبويب الشريحة.',
  'slides.motion.overrun_two': 'عنصران لا يكتملان أبدًا. زد مدة العرض من علامة تبويب الشريحة.',
  'slides.motion.overrun_few': '{n} عناصر لا تكتمل أبدًا. زد مدة العرض من علامة تبويب الشريحة.',
  'slides.motion.overrun_many': '{n} عنصرًا لا تكتمل أبدًا. زد مدة العرض من علامة تبويب الشريحة.',
  'slides.motion.overrun_other': '{n} عنصر لا تكتمل أبدًا. زد مدة العرض من علامة تبويب الشريحة.',
  'slides.tab_when': 'الشرط واللمس',
  'slides.when.legend': 'إظهار هذا العنصر',
  'slides.when.kind': 'الإظهار',
  'slides.when.kind_always': 'دائمًا',
  'slides.when.kind_value': 'عندما يكون حقل …',
  'slides.when.kind_time': 'حسب الوقت',
  'slides.when.kind_weekday': 'حسب يوم الأسبوع من حقل',
  'slides.when.kind_days': 'في أيام محددة من الأسبوع فقط',
  'slides.when.field': 'الحقل',
  'slides.when.op': 'الشرط',
  'slides.when.op_filled': 'غير فارغ',
  'slides.when.op_empty': 'فارغ',
  'slides.when.op_eq': 'يساوي',
  'slides.when.op_neq': 'لا يساوي',
  'slides.when.op_gt': 'أكبر من',
  'slides.when.op_gte': 'لا يقل عن',
  'slides.when.op_lt': 'أصغر من',
  'slides.when.op_lte': 'لا يزيد عن',
  'slides.when.op_after': 'بدءًا من (عند الموعد أو بعده)',
  'slides.when.op_before': 'قبل',
  'slides.when.op_between': 'بين',
  'slides.when.compare': 'المقارنة مع',
  'slides.when.compare_value': 'قيمة',
  'slides.when.compare_field': 'حقل آخر',
  'slides.when.value': 'القيمة',
  'slides.when.other': 'الحقل الآخر',
  'slides.when.compare_note': 'تُقارن الأرقام (4.50 أو 4,50) والتواريخ كأرقام وتواريخ، ويُقارن النص دون مراعاة حالة الأحرف.',
  'slides.when.point': 'النقطة الزمنية',
  'slides.when.from': 'من',
  'slides.when.to': 'حتى',
  'slides.when.point_type': 'النوع',
  'slides.when.point_time': 'وقت من اليوم (يوميًا)',
  'slides.when.point_field': 'حقل بيانات',
  'slides.when.point_at': 'تاريخ ووقت محددان',
  'slides.when.point_time_short': 'الوقت',
  'slides.when.point_at_short': 'التاريخ',
  'slides.when.offset': 'الإزاحة (د)',
  'slides.when.offset_note': 'تنقل الإزاحة النقطة الزمنية: ‎-15 تعني قبلها بربع ساعة.',
  'slides.when.date_note': 'يمكن أن يحتوي الحقل على 2026-12-03T14:00 (مع فارق التوقيت أو دونه)، أو 03.12.2026 14:00، أو 14:00، أو ثواني Unix. التاريخ بلا وقت يعني بداية ذلك اليوم.',
  'slides.when.weekday_in': 'يتضمن اليوم الحالي',
  'slides.when.weekday_not_in': 'لا يتضمن اليوم الحالي',
  'slides.when.weekday_note': 'يمكن أن يحتوي الحقل على Mo أو Monday أو 1 (وفق ISO: ‏1 = الاثنين، 7 = الأحد)، أو قوائم مثل Mo,We,Fr، أو نطاقات مثل Mo-Fr، أو تاريخ. اكتب أسماء الأيام بالإنجليزية أو كأرقام، فالأسماء العربية غير مدعومة بعد.',
  'slides.when.days': 'في هذه الأيام فقط',
  'slides.when.days_kind': 'في هذه الأيام',
  'slides.when.missing': 'عند غياب البيانات',
  'slides.when.missing_hide': 'إخفاؤه',
  'slides.when.missing_show': 'إظهاره',
  'slides.when.tz': 'المنطقة الزمنية',
  'slides.when.tz_screen': 'الخاصة بالشاشة',
  'slides.when.zone_note': 'تتحقق كل شاشة من هذا كل ثانية وفق منطقتها الزمنية (تُحدد في صفحة الشاشات). أدخل منطقة فقط إذا أردت تجاوزها.',
  'slides.when.preview': 'معاينة',
  'slides.when.preview_tz': 'منطقة المعاينة',
  'slides.when.now_shown': 'الآن {time} ({zone}): ظاهر',
  'slides.when.now_hidden': 'الآن {time} ({zone}): مخفي',
  'slides.when.now_missing_hidden': 'الآن {time} ({zone}): البيانات غائبة أو غير مقروءة، لذا هو مخفي',
  'slides.when.now_missing_shown': 'الآن {time} ({zone}): البيانات غائبة أو غير مقروءة، لذا هو ظاهر',
  'slides.when.value_none': '{field}: لا توجد قيمة بعد',
  'slides.when.value_plain': '{field} = {value}',
  'slides.when.value_read': '{field} = {value} ← {read}',
  'slides.when.value_unreadable': '{field} = {value}: ليس تاريخًا أو وقتًا',
  'slides.when.value_unreadable_days': '{field} = {value}: لم يُعثر على يوم من أيام الأسبوع',
  'slides.when.incomplete': 'اختر حقلًا لإكمال الشرط.',
  'slides.when.no_source': 'يتطلب هذا مصدر بيانات ببيانات متزامنة (صفحة مصادر البيانات).',
  'slides.when.loading': 'جارٍ التحميل …',
  'slides.when.has_condition': 'يظهر بشرط فقط',
  'slides.when.hidden_now': 'مخفي الآن بسبب شرطه (علامة تبويب الشرط)',

  // ---- simple ----
  'simple.view_label': 'العرض',

  // ---- library ----
  'library.view_label': 'العرض',

  // ---- simple ----
  'simple.help.title': 'كيف يمكننا مساعدتك؟',
  'simple.help.faq': 'أسئلة شائعة',
  'simple.help.more': 'هل تحتاج إلى الجداول أو التخطيطات أو الأدوات أو جدران الفيديو أو التقارير؟ تجدها في العرض المتقدم، ومع كل منها دليل كامل.',
  'simple.help.more_btn': 'فتح الأدلة الكاملة في العرض المتقدم',
  'simple.menu.admin': 'الإدارة',

  // ---- members ----
  'members.role.workspace_admin': 'مسؤول',

  // ---- admin ----
  'admin.role.admin': 'مسؤول',

  // ---- simple ----
  'simple.menu.change_server': 'تبديل الخادم',
  'simple.admin.update': 'يتوفر ScreenTinker {latest} (هذا الخادم يعمل بالإصدار {current}).',
  'simple.admin.update_how': 'طريقة التحديث',
  'simple.menu.plan': 'الخطة والفوترة',
  'simple.menu.settings': 'إعدادات الحساب',
  'simple.menu.help': 'المساعدة',
  'simple.home.title': 'ماذا تريد أن تفعل؟',
  'simple.home.your_screens': 'شاشاتك',
  'simple.home.no_screens': 'لا توجد شاشات بعد. توصيل شاشة يستغرق نحو دقيقتين.',
  'simple.task.add': 'إضافة شاشة',
  'simple.task.add_desc': 'وصّل تلفازًا أو جهازًا لوحيًا أو متصفحًا برمز من 6 أرقام',
  'simple.task.change': 'تغيير ما تعرضه شاشة',
  'simple.help.g2.title': 'تغيير ما تعرضه شاشة',
  'simple.task.change_desc': 'صور أو فيديوهات جديدة، أو نفس ما تعرضه شاشة أخرى',
  'simple.task.upload': 'رفع صور',
  'simple.task.upload_desc': 'أضف صورًا وفيديوهات، ثم اختر الشاشات التي تعرضها',
  'simple.task.team': 'فريقك',
  'simple.team.title': 'فريقك',
  'simple.task.team_desc': 'ادعُ شخصًا يساعدك في تحديث شاشاتك',
  'simple.team.invite_title': 'دعوة شخص',
  'simple.team.email': 'بريده الإلكتروني',
  'simple.team.can': 'ما يمكنه فعله',
  'simple.team.role_editor': 'يمكنه تحديث الشاشات',
  'simple.team.role_editor_desc': 'إضافة شاشات، وتغيير ما تعرضه، ورفع الصور والفيديوهات.',
  'simple.team.role_viewer': 'يمكنه المشاهدة فقط',
  'simple.team.role_viewer_desc': 'يرى الشاشات وما تعرضه، دون أن يغيّر شيئًا.',
  'simple.team.role_admin': 'يمكنه إدارة كل شيء',
  'simple.team.role_admin_desc': 'كل ما سبق، إضافة إلى دعوة الأشخاص وتغيير إعدادات مساحة العمل.',
  'simple.team.role_owner': 'المالك',

  // ---- team ----
  'team.role_owner': 'المالك',

  // ---- admin ----
  'admin.orgs.owner': 'المالك',
  'admin.owner': 'المالك',

  // ---- simple ----
  'simple.team.role_org_admin': 'مسؤول المؤسسة',

  // ---- imp ----
  'imp.role.org_admin': 'مسؤول المؤسسة',

  // ---- simple ----
  'simple.team.invite_btn': 'إرسال الدعوة',

  // ---- members ----
  'members.modal.send': 'إرسال الدعوة',

  // ---- simple ----
  'simple.team.bad_email': 'أدخل بريده الإلكتروني.',
  'simple.team.sent': 'أُرسلت الدعوة إلى {email}. ستصله رسالة فيها رابط للانضمام.',
  'simple.team.not_emailed': 'أُنشئت دعوة لـ {email}، لكن هذا الخادم لا يمكنه إرسال البريد. أرسل إليه الرابط بنفسك:',
  'simple.team.share_link': 'مشاركة رابط الدعوة',
  'simple.team.copy_link': 'نسخ رابط الدعوة',
  'simple.team.copied': 'تم نسخ رابط الدعوة.',

  // ---- mixer ----
  'mixer.toast.guest_copied': 'تم نسخ رابط الدعوة.',

  // ---- simple ----
  'simple.team.share_text': 'انضم إليّ على ScreenTinker لنتابع شاشاتنا معًا ({name}): {url}',
  'simple.team.failed': 'تعذّر إرسال الدعوة.',
  'simple.team.people': 'الأشخاص في مساحة العمل هذه',
  'simple.team.you': 'أنت',

  // ---- screen_share ----
  'screen_share.room.you': 'أنت',

  // ---- simple ----
  'simple.team.invited': 'تمت دعوته ولم ينضم بعد',
  'simple.team.cancel_invite': 'إلغاء الدعوة',

  // ---- members ----
  'members.button.cancel_invite': 'إلغاء الدعوة',

  // ---- simple ----
  'simple.team.remove': 'إزالة',

  // ---- device ----
  'device.remove': 'إزالة',
  'device.pl_item.remove': 'إزالة',
  'device.mirrors.remove': 'إزالة',

  // ---- content ----
  'content.audio_remove': 'إزالة',

  // ---- widget ----
  'widget.dir.remove_logo': 'إزالة',
  'widget.dir.remove_bg': 'إزالة',

  // ---- settings ----
  'settings.user.remove': 'إزالة',

  // ---- members ----
  'members.org.remove': 'إزالة',

  // ---- manage_ws ----
  'manage_ws.remove': 'إزالة',

  // ---- team ----
  'team.remove': 'إزالة',

  // ---- templates ----
  'templates.remove': 'إزالة',

  // ---- stock ----
  'stock.admin.remove': 'إزالة',

  // ---- canva ----
  'canva.remove': 'إزالة',

  // ---- rooms ----
  'rooms.delete': 'إزالة',

  // ---- signs ----
  'signs.brand.logo_remove': 'إزالة',

  // ---- auto ----
  'auto.unsubscribe': 'إزالة',

  // ---- wifi ----
  'wifi.remove': 'إزالة',

  // ---- passkey ----
  'passkey.remove': 'إزالة',

  // ---- sso ----
  'sso.delete': 'إزالة',

  // ---- scim ----
  'scim.remove': 'إزالة',

  // ---- admin ----
  'admin.remove': 'إزالة',

  // ---- servers ----
  'servers.remove': 'إزالة',

  // ---- corp ----
  'corp.where.remove': 'إزالة',

  // ---- bi ----
  'bi.delete': 'إزالة',

  // ---- cloud_app ----
  'cloud_app.remove': 'إزالة',

  // ---- migrate ----
  'migrate.ph_remove': 'إزالة',

  // ---- mixer ----
  'mixer.guest_remove': 'إزالة',

  // ---- screen_share ----
  'screen_share.room.remove': 'إزالة',

  // ---- simple ----
  'simple.team.remove_confirm': 'هل تريد إزالة {name} من مساحة العمل هذه؟ لن يتمكن بعدها من رؤية هذه الشاشات أو تغييرها.',
  'simple.team.nobody': 'أنت وحدك هنا حتى الآن.',
  'simple.working_invite': 'جارٍ إرسال الدعوة...',
  'simple.task.help': 'الحصول على مساعدة',
  'simple.task.help_desc': 'أدلة وإجابات عن الأسئلة الشائعة',
  'simple.status.online': 'تعرض الآن',
  'simple.status.offline': 'غير متصلة',

  // ---- device ----
  'device.liveness.offline': 'غير متصلة',
  'device.timeline.offline': 'غير متصلة',

  // ---- config_copy ----
  'config_copy.offline': 'غير متصلة',

  // ---- os_updates ----
  'os_updates.status.offline': 'غير متصلة',

  // ---- servers ----
  'servers.status.down': 'غير متصل',

  // ---- imp ----
  'imp.handover.status.offline': 'غير متصلة',
  'imp.handover.status.queued': 'غير متصلة',

  // ---- simple ----
  'simple.status.paused': 'متوقفة مؤقتًا بسبب خطتك',
  'simple.change.no_screens_title': 'أضف شاشة أولًا',
  'simple.change.pick_title': 'أي شاشة؟',
  'simple.change.what_title': 'ماذا تريد أن تعرض {name}؟',
  'simple.change.how_label': 'استبدال أو إضافة',
  'simple.change.replace': 'استبدال المعروض حاليًا',
  'simple.change.replace_desc': 'لن تعرض هذه الشاشة سوى الصور والفيديوهات الجديدة.',
  'simple.change.add': 'إضافة إلى المعروض حاليًا',
  'simple.change.add_desc': 'تُضاف العناصر الجديدة إلى ما يُعرض الآن.',
  'simple.change.add_shared': 'تُضاف العناصر الجديدة إلى ما يُعرض الآن، وتظهر أيضًا على {names} لأنها تعرض القائمة نفسها.',
  'simple.library.title': 'أو اختر من صورك وفيديوهاتك',
  'simple.library.use': 'عرض المحدد',
  'simple.library.use_n_one': 'عرض العنصر المحدد',
  'simple.library.use_n_other': 'عرض {n} عنصر محدد',
  'simple.library.use_n_two': 'عرض العنصرين المحددين',
  'simple.library.use_n_few': 'عرض {n} عناصر محددة',
  'simple.library.use_n_many': 'عرض {n} عنصرًا محددًا',
  'simple.uploading_one': 'جارٍ رفع ملف واحد...',
  'simple.uploading_other': 'جارٍ رفع {n} ملف...',
  'simple.uploading_two': 'جارٍ رفع ملفين...',
  'simple.uploading_few': 'جارٍ رفع {n} ملفات...',
  'simple.uploading_many': 'جارٍ رفع {n} ملفًا...',
  'simple.working': 'جارٍ الإرسال إلى شاشاتك...',
  'simple.done.shown_one': 'تم! {name} تعرضه الآن.',
  'simple.done.shown_other': 'تم! {name} تعرض الآن {n} عنصر.',
  'simple.done.shown_two': 'تم! {name} تعرض الآن عنصرين.',
  'simple.done.shown_few': 'تم! {name} تعرض الآن {n} عناصر.',
  'simple.done.shown_many': 'تم! {name} تعرض الآن {n} عنصرًا.',
  'simple.done.same_as': '{name} تعرض الآن نفس محتوى "{playlist}".',
  'simple.done.review': 'أُرسل للمراجعة. ستعرضه {name} بعد موافقة أحد المراجعين.',
  'simple.done.review_title': 'أُرسل للمراجعة',
  'simple.done.review_hint': 'تُراجَع التغييرات في مساحة عملك قبل وصولها إلى الشاشات. لن يتغير شيء على الشاشة حتى ذلك الحين.',
  'simple.upload.review_on_one': 'أُرسل للمراجعة. سيظهر على شاشة واحدة بعد موافقة أحد المراجعين.',
  'simple.upload.review_on_other': 'أُرسل للمراجعة. سيظهر على {n} شاشة بعد موافقة أحد المراجعين.',
  'simple.upload.review_on_two': 'أُرسل للمراجعة. سيظهر على شاشتين بعد موافقة أحد المراجعين.',
  'simple.upload.review_on_few': 'أُرسل للمراجعة. سيظهر على {n} شاشات بعد موافقة أحد المراجعين.',
  'simple.done.seconds': 'يصل التغيير إلى الشاشات خلال ثوانٍ قليلة، ويظهر العنصر الجديد عندما يحين دوره في العرض.',
  'simple.done.scheduled': "تم الحفظ. تتبع {name} جدولًا زمنيًا الآن، وسيظهر التغيير عند انتهائه.",
  'simple.done.home': 'العودة إلى الرئيسية',

  // ---- screen_share ----
  'screen_share.simple.home': 'العودة إلى الرئيسية',

  // ---- simple ----
  'simple.upload.title': 'اختر صورك وفيديوهاتك',
  'simple.upload.where_title_one': 'ما الشاشات التي ستعرضه؟',
  'simple.upload.where_title_other': 'ما الشاشات التي ستعرضها؟',
  'simple.upload.show_btn': 'العرض على هذه الشاشات',
  'simple.upload.later_hint': 'لا تحدد أي شاشة إذا أردت الاحتفاظ بها لوقت لاحق فقط.',
  'simple.where.save_only': 'الحفظ لوقت لاحق فقط',
  'simple.upload.saved_title': 'تم الحفظ',

  // ---- slides ----
  'slides.editor.saved': 'تم الحفظ',

  // ---- storage ----
  'storage.saved': 'تم الحفظ',

  // ---- rooms ----
  'rooms.saved': 'تم الحفظ',

  // ---- curbside ----
  'curbside.dash.saved': 'تم الحفظ',

  // ---- auto ----
  'auto.saved': 'تم الحفظ',

  // ---- social ----
  'social.saved': 'تم الحفظ',

  // ---- news ----
  'news.simple.done_saved_title': 'تم الحفظ',

  // ---- energy ----
  'energy.saved_toast': 'تم الحفظ',

  // ---- fresh ----
  'fresh.saved': 'تم الحفظ',

  // ---- wifi ----
  'wifi.saved': 'تم الحفظ',

  // ---- sso ----
  'sso.saved': 'تم الحفظ',

  // ---- scim ----
  'scim.saved': 'تم الحفظ',

  // ---- admin ----
  'admin.plugins.saved': 'تم الحفظ',

  // ---- platform ----
  'platform.tvsafe.saved': 'تم الحفظ',

  // ---- trust ----
  'trust.pub.saved': 'تم الحفظ',

  // ---- simple ----
  'simple.upload.saved_one': 'تم حفظ ملفك. يمكنك عرضه على شاشة في أي وقت من "تغيير ما تعرضه شاشة".',
  'simple.upload.saved_other': 'تم حفظ ملفاتك ({n}). يمكنك عرضها على شاشة في أي وقت من "تغيير ما تعرضه شاشة".',
  'simple.upload.shown_on_one': 'تم! تعرضها الآن شاشة واحدة.',
  'simple.upload.shown_on_other': 'تم! تعرضها الآن {n} شاشة.',
  'simple.upload.shown_on_two': 'تم! تعرضها الآن شاشتان.',
  'simple.upload.shown_on_few': 'تم! تعرضها الآن {n} شاشات.',
  'simple.waiting_hint': 'مستوردة من خادم آخر. شغّل مشغّلًا وأقرنه هنا ليحل محل هذه الشاشة بقائمة تشغيلها ومجموعاتها وجداولها.',
  'simple.help.g1.title': 'توصيل شاشة',
  'simple.help.g1.s1': 'افتح المشغّل على التلفاز أو الجهاز اللوحي أو الكمبيوتر الذي ستستخدمه: ثبّت تطبيق Android، أو افتح صفحة ‎/player من هذا الموقع في متصفحه.',
  'simple.help.g1.s2': 'لا يوجد تلفاز قريب؟ افتح المشغّل في علامة تبويب أخرى لتجربته.',
  'simple.help.g1.s3': 'يعرض المشغّل رمزًا من 6 أرقام. اختر هنا "إضافة شاشة" واكتبه.',
  'simple.help.g1.s4': 'أعطِ الشاشة اسمًا تعرفه بسهولة، مثل "الواجهة الأمامية".',
  'simple.help.g2.s1': 'اختر "تغيير ما تعرضه شاشة"، أو اضغط على الشاشة ضمن "شاشاتك".',
  'simple.help.g2.s2': 'اختر "استبدال" لعرض الجديد فقط، أو "إضافة" للإبقاء على ما يُعرض حاليًا.',
  'simple.help.g2.s3': 'ارفع صورًا أو فيديوهات، أو اختر مما رفعته سابقًا، أو اعرض ما تعرضه شاشة أخرى.',
  'simple.help.g2.s4': 'تتحدّث الشاشة خلال ثوانٍ قليلة.',
  'simple.help.g3.title': 'رفع الصور والفيديوهات',
  'simple.help.g3.s1': 'اختر "رفع صور" وحدد ما تشاء من الملفات، أو اسحبها إلى الصفحة.',
  'simple.help.g3.s2': 'حدد الشاشات التي ستعرضها، أو ألغِ تحديدها كلها للاحتفاظ بالملفات لوقت لاحق.',
  'simple.help.g3.s3': 'تظهر كل صورة لمدة 10 ثوانٍ، وتُعرض الفيديوهات حتى نهايتها.',
  'simple.help.q1': 'ما الأجهزة التي يمكنني استخدامها كشاشة؟',
  'simple.help.a1': 'أجهزة Android TV وصناديق التلفاز والأجهزة اللوحية، وFire TV، وتلفازات LG وSamsung الذكية، وRaspberry Pi، وWindows، وChromeOS، أو أي جهاز فيه متصفح ويب.',
  'simple.help.q2': 'شاشتي لا تتغير. ماذا أفعل؟',
  'simple.help.a2': 'تأكد من ظهور "تعرض الآن" بجانب الشاشة في الصفحة الرئيسية. إذا ظهر "غير متصلة"، فتحقق من أن الجهاز يعمل ومتصل بالإنترنت، وستصله تغييراتك فور عودة الاتصال.',
  'simple.help.q3': 'ماذا يحدث إذا انقطع الإنترنت؟',
  'simple.help.a3': 'تحتفظ الشاشات بالمحتوى لديها وتواصل عرضه، وتصل التغييرات الجديدة عند عودة الاتصال.',
  'simple.help.q4': 'ما الملفات التي يمكنني رفعها؟',
  'simple.help.a4': 'الصور (JPEG وPNG وGIF وWebP) والفيديوهات (يُفضّل MP4) والملفات الصوتية. ويمكن رفع ملفات PDF من صفحة المحتوى في العرض المتقدم.',
  'simple.help.q5': 'كيف أعيد تسمية شاشة أو أزيلها؟',
  'simple.help.a5': 'انتقل إلى العرض المتقدم من أعلى الصفحة، وافتح الشاشات، وانقر على الشاشة، ثم استخدم إعادة التسمية أو الإزالة أعلى صفحتها.',
  'simple.help.q6': 'هل يمكنني عرض محتوى مختلف في أوقات مختلفة من اليوم؟',
  'simple.help.a6': 'نعم، من صفحة الجدول في العرض المتقدم. أما في العرض البسيط فتعرض الشاشة المحتوى نفسه دائمًا حتى تغيّره.',
  'simple.help.trial_q': 'كيف تعمل التجربة المجانية؟',
  'simple.help.trial_a': 'تحصل على خطة Pro لمدة 14 يومًا بكل ميزاتها ودون بطاقة دفع. عند انتهائها تنتقل إلى الخطة المجانية: لا يُحذف شيء، لكن الشاشات الزائدة على حد الخطة المجانية تتوقف مؤقتًا حتى تختار خطة.',
  'simple.menu.workspace': 'مساحة العمل',

  // ---- storage ----
  'storage.scope_workspace': 'مساحة العمل',

  // ---- energy ----
  'energy.col.workspace': 'مساحة العمل',

  // ---- admin ----
  'admin.col.workspace': 'مساحة العمل',

  // ---- platform ----
  'platform.att.col_workspace': 'مساحة العمل',
  'platform.traffic.col_workspace': 'مساحة العمل',

  // ---- corp ----
  'corp.kind.workspace': 'مساحة العمل',
  'corp.slots.col_workspace': 'مساحة العمل',

  // ---- simple ----
  'simple.menu.more_workspaces': '{n} أخرى في العرض المتقدم',
  'simple.home.in_workspace': 'في {name}',
  'simple.home.title_viewer': 'نظرة سريعة على شاشاتك',
  'simple.home.no_screens_viewer': 'لا توجد شاشات متاحة.',
  'simple.home.viewer_note': 'يمكنك الاطلاع على مساحة العمل هذه فقط. لتغيير ما تعرضه الشاشات، اطلب صلاحية التعديل من مسؤول مساحة العمل.',
  'simple.fresh.line_months_one': 'شاشة واحدة لم تتغير منذ {months} من الأشهر. هل تجدد محتواها؟',
  'simple.fresh.line_months_other': '{n} شاشة لم تتغير منذ {months} من الأشهر. هل تجدد محتواها؟',
  'simple.fresh.line_months_two': 'شاشتان لم تتغيرا منذ {months} من الأشهر. هل تجدد محتواهما؟',
  'simple.fresh.line_months_few': '{n} شاشات لم تتغير منذ {months} من الأشهر. هل تجدد محتواها؟',
  'simple.fresh.line_days_one': 'شاشة واحدة لم تتغير منذ {days} من الأيام. هل تجدد محتواها؟',
  'simple.fresh.line_days_other': '{n} شاشة لم تتغير منذ {days} من الأيام. هل تجدد محتواها؟',
  'simple.fresh.line_days_two': 'شاشتان لم تتغيرا منذ {days} من الأيام. هل تجدد محتواهما؟',
  'simple.fresh.line_days_few': '{n} شاشات لم تتغير منذ {days} من الأيام. هل تجدد محتواها؟',
  'simple.fresh.later': 'ليس الآن',

  // ---- feedback ----
  'feedback.not_now': 'ليس الآن',

  // ---- sponsor ----
  'sponsor.banner.later': 'ليس الآن',

  // ---- upgrade ----
  'upgrade.not_now': 'ليس الآن',

  // ---- simple ----
  'simple.fresh.cta_one': 'تغيير المحتوى',
  'simple.fresh.cta_other': 'تغيير المحتوى',
  'simple.help.g4.title': 'إنشاء لافتة',

  // ---- signs ----
  'signs.task': 'إنشاء لافتة',
  'signs.title': 'إنشاء لافتة',
  'signs.onboarding_btn': 'إنشاء لافتة',

  // ---- simple ----
  'simple.help.g4.s1': 'في الصفحة الرئيسية، اضغط على إنشاء لافتة واختر تصميمًا: عروض خاصة، أو ساعات العمل، أو تخفيضات، وغيرها.',
  'simple.help.g4.s2': 'اكتب النص وشاهد المعاينة تتغير مباشرة. تأتي الألوان والشعار من علامتك التجارية.',
  'simple.help.g4.s3': 'حدد الشاشات التي ستعرضها. لتغييرها لاحقًا، أنشئها من جديد أو افتحها من الشرائح في العرض المتقدم.',
  'simple.coming.title': 'ما القادم؟',
  'simple.coming.now': 'الآن: {what}',
  'simple.coming.shows': 'تعرض "{name}"',
  'simple.coming.off': 'تنطفئ الشاشة',
  'simple.coming.on': 'تعمل الشاشة',
  'simple.coming.nothing': 'لا شيء للعرض',
  'simple.coming.default': 'تعرض صورة الاستعداد',
  'simple.coming.today': 'اليوم',

  // ---- schedule ----
  'schedule.today': 'اليوم',

  // ---- calendar ----
  'calendar.widget.title_ph': 'اليوم',

  // ---- simple ----
  'simple.coming.tomorrow': 'غدًا',
  'simple.coming.none': 'لا تغييرات اليوم أو غدًا.',
  'simple.coming.failed': 'تعذّر التحقق الآن.',
  'simple.task.requests': 'طلبات الآخرين',
  'simple.req.title': 'طلبات الآخرين',
  'simple.task.requests_desc': 'وافق على ما يرسله الناس إليك، أو شارك رابط طلب',
  'simple.req.intro': 'يمكن لمن ليس لديهم حساب إرسال ملصقات وفيديوهات إليك عبر رابط طلب. لا يظهر شيء حتى توافق عليه.',
  'simple.req.waiting': 'بانتظارك',
  'simple.req.none': 'لا يوجد شيء بانتظارك.',
  'simple.req.when_where': 'من {start} إلى {end} · {where}',
  'simple.req.approve': 'موافقة',

  // ---- review ----
  'review.approve': 'موافقة',

  // ---- social ----
  'social.approve': 'موافقة',

  // ---- admin ----
  'admin.plugins.approve': 'موافقة',

  // ---- simple ----
  'simple.req.decline': 'رفض',

  // ---- review ----
  'review.request_decline': 'رفض',

  // ---- creq ----
  'creq.reject': 'رفض',

  // ---- simple ----
  'simple.req.why': 'اذكر لهم السبب',
  'simple.req.send_decline': 'إرسال',

  // ---- servers ----
  'servers.send': 'إرسال',

  // ---- feedback ----
  'feedback.send': 'إرسال',

  // ---- simple ----
  'simple.req.approved': 'تمت الموافقة. سيظهر على تلك الشاشات في التواريخ المحددة.',
  'simple.req.declined': 'تم الرفض وإبلاغهم بالسبب.',
  'simple.req.links': 'روابط الطلبات',
  'simple.req.no_links': 'لا توجد روابط طلبات بعد.',
  'simple.req.share': 'مشاركة الرابط',
  'simple.req.shared': 'تم النسخ، والرابط جاهز للصق.',
  'simple.req.copy_failed': 'انسخ الرابط أعلاه يدويًا.',
  'simple.req.new': 'إنشاء رابط طلب',
  'simple.req.new_q1': 'ماذا تريد أن يرسل إليك الناس؟',
  'simple.req.new_q1_label': 'أعطِ الرابط اسمًا',
  'simple.req.new_q1_placeholder': 'ملصقات لشاشات الردهة',
  'simple.req.next': 'التالي',

  // ---- onboarding ----
  'onboarding.next': 'التالي',

  // ---- playlist ----
  'playlist.preview_next': 'التالي',

  // ---- schedule ----
  'schedule.next': 'التالي',

  // ---- queue ----
  'queue.staff.next': 'التالي',
  'queue.dash.next': 'التالي',

  // ---- servers ----
  'servers.next': 'التالي',

  // ---- corp ----
  'corp.slot.next': 'التالي',

  // ---- orgov ----
  'orgov.next': 'التالي',

  // ---- screen_share ----
  'screen_share.simple.next': 'التالي',

  // ---- simple ----
  'simple.req.new_q2': 'ما الشاشات التي يمكنهم اختيارها؟',
  'simple.req.new_q2_hint': 'حدد شاشة واحدة على الأقل. لا يرى الناس سوى أسماء الشاشات.',
  'simple.req.no_screens': 'أضف شاشة أولًا.',
  'simple.req.make_link': 'إنشاء الرابط',
  'simple.req.new_done': 'رابطك جاهز',
  'simple.req.new_done_body': 'شاركه مع من تريد أن يرسلوا إليك. لا يظهر أي شيء قبل موافقتك.',
  'simple.energy.line': 'استهلكت شاشاتك نحو {kwh} كيلوواط ساعة هذا الشهر.',
  'simple.energy.line_saved': 'استهلكت شاشاتك نحو {kwh} كيلوواط ساعة هذا الشهر، ووفّرت جداول التشغيل {saved} كيلوواط ساعة.',
  'simple.energy.more': 'عرض التفاصيل',
  'simple.mirrors.title_one': 'تظهر أيضًا في مكان آخر',
  'simple.mirrors.title_other': 'تظهر أيضًا في {n} مكان آخر',
  'simple.mirrors.title_two': 'تظهر أيضًا في مكانين آخرين',
  'simple.mirrors.title_few': 'تظهر أيضًا في {n} أماكن أخرى',
  'simple.mirrors.title_many': 'تظهر أيضًا في {n} مكانًا آخر',
  'simple.zone.playlist_desc': 'ما تعرضه {screen} في منطقة {zone}. أنشأه العرض البسيط، وتبقى المناطق الأخرى على قائمة التشغيل المشتركة.',
  'simple.waiting.title': 'توجد تغييرات أخرى تنتظر على هذه الشاشة',
  'simple.waiting.lead_one': 'في قائمة هذه الشاشة أيضًا عنصر أُضيف ولم يُنشر بعد:',
  'simple.waiting.lead_other': 'في قائمة هذه الشاشة أيضًا {n} عنصر أُضيفت ولم تُنشر بعد:',
  'simple.waiting.lead_two': 'في قائمة هذه الشاشة أيضًا عنصران أُضيفا ولم يُنشرا بعد:',
  'simple.waiting.lead_few': 'في قائمة هذه الشاشة أيضًا {n} عناصر أُضيفت ولم تُنشر بعد:',
  'simple.waiting.lead_many': 'في قائمة هذه الشاشة أيضًا {n} عنصرًا أُضيفت ولم تُنشر بعد:',
  'simple.waiting.more_one': 'وعنصر آخر',
  'simple.waiting.more_other': 'و{n} غيرها',
  'simple.waiting.more_two': 'وعنصران آخران',
  'simple.waiting.question': 'هل تريد عرض ما اخترته الآن فقط (وتبقى العناصر الأخرى بانتظار من يراجعها)، أم عرضها هي أيضًا؟',
  'simple.waiting.mine': 'ما اخترته فقط',
  'simple.waiting.all': 'عرضها أيضًا',
  'simple.waiting.unnamed': 'عنصر',
  'simple.waiting.cancelled': 'لم يتغير شيء على الشاشة.',

  // ---- onboarding ----
  'onboarding.back': 'رجوع',

  // ---- device ----
  'device.remote.back': 'رجوع',

  // ---- playlist ----
  'playlist.back': 'رجوع',

  // ---- library ----
  'library.add.back': 'رجوع',

  // ---- kiosk ----
  'kiosk.site_back': 'رجوع',

  // ---- imp ----
  'imp.back': 'رجوع',

  // ---- migrate ----
  'migrate.back': 'رجوع',

  // ---- onboarding ----
  'onboarding.skip': 'تخطٍّ الآن',
  'onboarding.go_to_dashboard': 'الانتقال إلى لوحة التحكم',
  'onboarding.pair_display': 'توصيل الشاشة',

  // ---- pair_link ----
  'pair_link.confirm': 'توصيل الشاشة',

  // ---- onboarding ----
  'onboarding.step.welcome.title': 'مرحبًا بك في {brandName}!',
  'onboarding.step.welcome.intro': 'لنجعل شاشة تعرض شيئًا من محتواك. يستغرق ذلك نحو خمس دقائق.',
  'onboarding.step.welcome.guide_through': 'ثلاث خطوات سريعة:',
  'onboarding.step.welcome.bullet_download': 'افتح المشغّل على تلفازك، أو في علامة تبويب أخرى لتجربته',
  'onboarding.step.welcome.bullet_pair': 'وصّله بالرمز المكوّن من 6 أرقام الذي يعرضه',
  'onboarding.step.welcome.bullet_upload': 'اختر ما يعرضه: صورة أو فيديو من عندك، أو العينة الجاهزة',
  'onboarding.step.player.title': 'الخطوة 1: افتح المشغّل',
  'onboarding.step.player.intro': 'تعمل شاشتك بتطبيق مشغّل صغير. اختر ما لديك:',
  'onboarding.step.player.android_label': 'Android APK',
  'onboarding.step.player.android_desc': 'صناديق التلفاز والأجهزة اللوحية وFire TV',
  'onboarding.step.player.web_label': 'مشغّل الويب',

  // ---- device ----
  'device.info.web_player': 'مشغّل الويب',

  // ---- onboarding ----
  'onboarding.step.player.web_desc': 'أي متصفح، أو Raspberry Pi، أو ChromeOS',
  'onboarding.step.player.url_hint': 'افتح التطبيق على شاشتك وأدخل عنوان الخادم هذا:',
  'onboarding.step.pair.title': 'الخطوة 2: وصّل شاشتك',
  'onboarding.step.pair.intro': 'اكتب الرمز المكوّن من 6 أرقام الظاهر على شاشتك.',
  'onboarding.step.pair.name_placeholder': 'اسم الشاشة (مثال: تلفاز الردهة)',
  'onboarding.step.upload.title': 'الخطوة 3: اختر ما تعرضه',
  'onboarding.step.upload.intro': 'ارفع صورك أو فيديوهاتك، أو استخدم العينة الجاهزة لتراها تعمل فورًا.',
  'onboarding.step.upload.click_to_select': 'انقر لاختيار الصور أو الفيديوهات، بأي عدد تريده، أو أفلتها هنا',
  'onboarding.step.upload.formats': 'MP4, WebM, JPEG, PNG, GIF, MP3, WAV',
  'onboarding.step.upload.uploading': 'جارٍ الرفع...',

  // ---- content ----
  'content.upload_progress': 'جارٍ الرفع...',

  // ---- migrate ----
  'migrate.uploading': 'جارٍ الرفع...',

  // ---- onboarding ----
  'onboarding.step.done.title': 'شاشتك تعمل!',
  'onboarding.step.done.intro_url': 'شاشتك جاهزة. الصق الرابط أدناه في المشغّل لتبدأ العمل.',
  'onboarding.step.done.intro': 'شاشتك متصلة وتعرض محتواك. ألقِ نظرة!',
  'onboarding.step.done.assign_label': 'ماذا تعرض هذه الشاشة؟',
  'onboarding.step.done.assign_none': 'لا شيء بعد',
  'onboarding.step.done.whats_next': 'ما الخطوة التالية؟',
  'onboarding.step.done.next_content': 'أضف المزيد من المحتوى في <strong>مكتبة المحتوى</strong>',
  'onboarding.step.done.next_layouts': 'أنشئ تخطيطات متعددة المناطق في <strong>التخطيطات</strong>',
  'onboarding.step.done.next_schedule': 'اعرض محتوى مختلفًا في أوقات مختلفة من <strong>الجدول</strong>',
  'onboarding.step.done.next_widgets': 'أضف أدوات حية (ساعة، طقس، شريط أخبار) من <strong>الأدوات</strong>',
  'onboarding.step.done.next_kiosk': 'أنشئ شاشات تفاعلية في <strong>الكشك التفاعلي</strong>',
  'onboarding.step.done.next_designer': 'صمّم محتوى خاصًا بك في <strong>المصمّم</strong>',
  'onboarding.toast.invalid_code': 'أدخل رمزًا صالحًا من 6 أرقام',
  'onboarding.toast.pairing': 'جارٍ الإقران...',
  'onboarding.toast.pair_failed': 'فشل الإقران',
  'onboarding.toast.pair_failed_with_error': 'فشل الإقران: {error}',
  'onboarding.toast.paired': 'تم توصيل الشاشة!',
  'onboarding.toast.display_created': 'تم إنشاء الشاشة، انسخ رابطها إلى المشغّل',
  'onboarding.toast.uploaded_assigning': 'تم الرفع! جارٍ الإرسال إلى شاشتك...',
  'onboarding.toast.content_assigned': 'أُرسل إلى شاشتك!',
  'onboarding.toast.upload_failed': 'فشل الرفع',

  // ---- widget ----
  'widget.picker.upload_failed': 'فشل الرفع',

  // ---- api ----
  'api.err.upload_failed': 'فشل الرفع',

  // ---- onboarding ----
  'onboarding.toast.playlist_assigned': 'تم تعيين قائمة التشغيل',
  'onboarding.toast.assign_failed': 'تعذّر تعيين قائمة التشغيل هذه',
  'onboarding.toast.publish_failed': 'تعذّر نشر قائمة التشغيل، لذا لن يُعرض شيء بعد',
  'onboarding.toast.error_with_error': 'خطأ: {error}',
  'onboarding.step.player.try_browser_title': 'لا يوجد تلفاز قريب؟ جرّبه في هذا المتصفح',
  'onboarding.step.player.try_browser_btn': 'فتح مشغّل الويب',
  'onboarding.step.upload.use_sample': 'استخدام صورة جاهزة',
  'onboarding.step.upload.or': 'أو',

  // ---- cloud_folders ----
  'cloud_folders.or': 'أو',

  // ---- m365 ----
  'm365.intro_perm_or': 'أو',

  // ---- smart ----
  'smart.or': 'أو',

  // ---- onboarding ----
  'onboarding.step.done.next_another_screen': 'أضف شاشتك التالية من <strong>الشاشات ← إضافة شاشة</strong>',
  'onboarding.step.done.next_playlist': 'اعرض عدة صور وفيديوهات بالتناوب في <strong>قائمة تشغيل</strong>',
  'onboarding.step.done.next_templates': 'ابدأ بتصميم جاهز من <strong>القوالب</strong>',
  'onboarding.step.done.next_all_features': 'هل تحتاج إلى المزيد؟ انتقل إلى العرض <strong>المتقدم</strong> من أعلى القائمة',
  'onboarding.trial.title': 'تجربة {plan}: الأيام المتبقية {n}',
  'onboarding.trial.body': 'كل الميزات مفتوحة لك خلال التجربة: حتى {devices} من الشاشات، والتحكم عن بُعد، وعرض الوسائط من رابط مباشرة. لا حاجة إلى بطاقة، ولن تدفع شيئًا ما لم تختر خطة.',
  'onboarding.trial.see_plans': 'مقارنة الخطط',
  'onboarding.step.upload.uploading_n': 'جارٍ رفع الملفات ({n})...',
  'onboarding.toast.content_assigned_n': 'تم إرسال العناصر إلى شاشتك ({n})!',
  'onboarding.step.upload.same_as_label': 'أو اعرض ما تعرضه شاشة أخرى:',
  'onboarding.step.upload.same_as_btn': 'استخدام هذه',

  // ---- ai_guide ----
  'ai_guide.use_this': 'استخدام هذه',

  // ---- onboarding ----
  'onboarding.toast.sent_for_review': 'أُرسل للمراجعة',
  'onboarding.step.done.intro_review': 'شاشتك متصلة. أُرسل محتواك للمراجعة وسيظهر بعد موافقة أحد المراجعين.',
  'onboarding.toast.sample_failed': 'تعذّرت إضافة العينة. جرّب رفع ملف من عندك.',
  'onboarding.step.player.all_downloads': 'أجهزة أخرى: BrightSign وLG وSamsung وRaspberry Pi وWindows وChromeOS ←',
  'onboarding.step.upload.tap_to_select': 'اضغط لاختيار الصور أو الفيديوهات، بأي عدد تريده',
  'onboarding.step.player.try_browser_desc_auto': 'افتح مشغّل الويب في علامة تبويب جديدة. سيتصل بحسابك تلقائيًا دون كتابة أي رمز.',
  'onboarding.toast.browser_paired': 'مشغّل الويب في هذا المتصفح متصل.',
  'onboarding.step.pair.browser_paired': 'مشغّل الويب الذي فتحته في هذا المتصفح متصل بالفعل، ولا حاجة إلى كتابة شيء هنا.',

  // ---- device ----
  'device.form.timezone_label': 'المنطقة الزمنية للجدول',

  // ---- config_copy ----
  'config_copy.field.timezone': 'المنطقة الزمنية للجدول',

  // ---- device ----
  'device.form.timezone_auto': 'تلقائي: كما تُبلغ عنها الشاشة ({zone})',
  'device.form.timezone_auto_none': 'تلقائي: لم تُبلغ الشاشة عن منطقتها بعد',
  'device.form.timezone_hint': 'تُحسب جداول هذه الشاشة وفق هذه المنطقة.',
  'device.pl_item.orphan_zone': 'منطقة من تخطيط آخر، أعد تعيينها',
  'device.pl_item.orphan_zone_tip': 'منطقة هذا العنصر ليست ضمن التخطيط الحالي للجهاز. سيظل يُعرض (في أكبر منطقة)، لكن الأفضل أن تنقله إلى منطقة من هذا التخطيط.',
  'device.apk.behind': 'أقدم من التطبيق الذي يوفّره هذا الخادم (الإصدار {version})',
  'device.apk.signature_mismatch': 'لا يمكن تثبيت التحديث إلى الإصدار {version}: ملف APK موقّع بمفتاح مختلف عن التطبيق المثبّت على هذه الشاشة. ثبّت النسخة المطابقة، أو أزل التطبيق وأعد تثبيته.',
  'device.apk.signature_mismatch_toast': 'لم يُثبَّت التحديث إلى الإصدار {version}: ملف APK موقّع بمفتاح مختلف عن التطبيق المثبّت على هذه الشاشة.',
  'device.simple.sent_to_screen': 'أُرسل إلى شاشتك، وسيظهر التحديث خلال ثوانٍ قليلة.',
  'device.simple.needs_review': 'أُرسل للمراجعة. سيظهر على هذه الشاشة بعد موافقة أحد المراجعين.',
  'device.simple.publish_failed': 'تمت الإضافة، لكن تعذّر الإرسال إلى الشاشة. استخدم زر النشر أعلاه.',
  'device.back': 'العودة إلى الشاشات',
  'device.owner_label': 'المالك: {owner}',
  'device.rename': 'إعادة تسمية',

  // ---- content ----
  'content.rename_btn': 'إعادة تسمية',

  // ---- library ----
  'library.folder.rename': 'إعادة تسمية',
  'library.folder.rename_ok': 'إعادة تسمية',
  'library.tag.rename_go': 'إعادة تسمية',

  // ---- passkey ----
  'passkey.rename': 'إعادة تسمية',

  // ---- servers ----
  'servers.rename': 'إعادة تسمية',

  // ---- org_rename ----
  'org_rename.rename': 'إعادة تسمية',

  // ---- device ----
  'device.preview_btn': 'معاينة',
  'device.preview_mode.label': 'معاينة',

  // ---- library ----
  'library.add.preview': 'معاينة',

  // ---- widget ----
  'widget.preview': 'معاينة',
  'widget.preview_title': 'معاينة',

  // ---- settings ----
  'settings.preview': 'معاينة',

  // ---- templates ----
  'templates.preview': 'معاينة',

  // ---- kiosk ----
  'kiosk.preview': 'معاينة',

  // ---- config_copy ----
  'config_copy.field.preview_mode': 'معاينة',

  // ---- mixer ----
  'mixer.preview': 'معاينة',

  // ---- device ----
  'device.screenshot_btn': 'لقطة شاشة',

  // ---- wall ----
  'wall.panel_screenshot': 'لقطة شاشة',

  // ---- device ----
  'device.owner_provision.btn': 'مالك الجهاز',
  'device.owner_provision.tip': 'جعل التطبيق مالكًا لهذا الجهاز (تحديثات صامتة، وإعادة تشغيل، ووضع كشك، وضبط الوقت)',
  'device.owner_provision.title': 'إعداد التطبيق مالكًا للجهاز',
  'device.owner_provision.intro': 'وضع مالك الجهاز (device owner) اختياري، ويتيح التحديثات الصامتة وإعادة التشغيل السليمة وقفل الكشك وضبط الوقت. سجّل جهازًا جديدًا أو مُعادًا إلى إعدادات المصنع عبر رمز QR أو ADB.',
  'device.owner_provision.qr_hint': 'أعد الجهاز إلى إعدادات المصنع، واضغط 6 مرات على شاشة الترحيب في معالج الإعداد، ثم امسح هذا الرمز.',
  'device.owner_provision.adb_label': 'أو عبر ADB (جهاز جديد بلا حسابات، مع تفعيل تصحيح أخطاء USB):',
  'device.owner_provision.copy': 'نسخ',
  'device.enrol.copy': 'نسخ',
  'device.view.copy': 'نسخ',
  'device.debug.copy': 'نسخ',

  // ---- playlist ----
  'playlist.bulk.copy': 'نسخ',

  // ---- slides ----
  'slides.edit.copy': 'نسخ',

  // ---- settings ----
  'settings.2fa_recovery_copy': 'نسخ',

  // ---- qr ----
  'qr.copy': 'نسخ',

  // ---- queue ----
  'queue.dash.copy': 'نسخ',

  // ---- curbside ----
  'curbside.dash.copy': 'نسخ',

  // ---- auto ----
  'auto.copy': 'نسخ',

  // ---- enroll ----
  'enroll.copy': 'نسخ',

  // ---- scim ----
  'scim.copy': 'نسخ',

  // ---- admin ----
  'admin.copy': 'نسخ',
  'admin.copy_command': 'نسخ',

  // ---- sitecache ----
  'sitecache.copy': 'نسخ',

  // ---- support ----
  'support.copy': 'نسخ',

  // ---- device ----
  'device.owner_provision.copied': 'تم نسخ الأمر',
  'device.owner_provision.constraints': 'يتطلب جهازًا جديدًا أو مُعادًا إلى إعدادات المصنع وبلا حسابات، وقبل تسجيل أي تطبيق آخر مالكًا للجهاز. إذا كان الجهاز مُدارًا عبر نظام MDM، يبقى ScreenTinker على المستوى 0/1 ويتولى MDM التحديثات.',
  'device.owner_provision.error': 'تعذّر تحميل بيانات الإعداد',
  'device.owner_provision.verified_from_apk': 'تم التحقق من التوقيع من ملف APK الحالي على الخادم، لذا يطابق دائمًا النسخة التي يثبّتها.',
  'device.owner_provision.fallback_checksum': 'لا يوجد ملف APK على الخادم بعد، ويُستخدم المجموع الاختباري الاحتياطي. ارفع ملف APK للمشغّل قبل الإعداد.',
  'device.owner_provision.qr_alt': 'رمز QR للإعداد',
  'device.tier2.label': 'مالك الجهاز:',
  'device.tier2.tip': 'أوامر إضافية متاحة لأن التطبيق مالك لهذا الجهاز',
  'device.tier2.reboot': 'إعادة التشغيل',
  'device.tier2.reboot_confirm': 'هل تريد إعادة تشغيل هذه الشاشة الآن؟',
  'device.tier2.lock': 'قفل الشاشة',
  'device.tier2.kiosk_on': 'تفعيل قفل الكشك',
  'device.tier2.kiosk_off': 'إلغاء قفل الكشك',
  'device.tier2.sent': 'تم إرسال الأمر',
  'device.tier2.power_menu': 'قائمة الطاقة',
  'device.tier2.label_linux': 'النظام:',
  'device.tier2.tip_linux': 'أوامر إضافية أعلن هذا المشغّل عن دعمها (جلسة الكشك، والطاقة)',
  'device.terminal.mode_oneshot': 'أمر واحد',
  'device.terminal.mode_interactive': 'تفاعلي',

  // ---- slides ----
  'slides.interactive.title': 'تفاعلي',

  // ---- device ----
  'device.terminal.welcome_linux': 'سطر أوامر ScreenTinker على مشغّل Linux. اكتب أمرًا أو اضغط على أحد الأوامر الجاهزة، ويُنفَّذ كل أمر مرة واحدة ويعرض ناتجه.',
  'device.terminal.placeholder_linux': 'أمر، مثل vcgencmd measure_temp',
  'device.terminal.uid_note_linux': 'تعمل الأوامر المفردة بمستخدم خدمة المشغّل. استخدم الوضع التفاعلي للحصول على طرفية حقيقية (sudo والمحررات وبرامج ملء الشاشة).',
  'device.terminal.push_deb': 'تثبيت حزمة (رابط ‎.deb)',
  'device.terminal.push_deb_hint': 'ينزّل المشغّل الملف من الرابط ويثبّته باستخدام dpkg. استخدمه للمشغّل نفسه أو لأداة دعم.',
  'device.terminal.deb_ph': 'https://…/package_all.deb',
  'device.terminal.deb_sent': 'أُرسل أمر تثبيت الحزمة',
  'device.terminal.deb_install': 'تثبيت',

  // ---- templates ----
  'templates.install': 'تثبيت',

  // ---- device ----
  'device.terminal.welcome_windows': 'سطر أوامر PowerShell من ScreenTinker على مشغّل Windows. اكتب أمرًا أو اضغط على أحد الأوامر الجاهزة، ويُنفَّذ كل أمر مرة واحدة ويعرض ناتجه.',
  'device.terminal.placeholder_windows': 'أمر PowerShell، مثل Get-PSDrive C',
  'device.terminal.uid_note_windows': 'تعمل الأوامر المفردة في PowerShell بحساب مستخدم المشغّل المسجَّل دخوله، لا بصلاحية المسؤول. استخدم الوضع التفاعلي لجلسة PowerShell مباشرة.',
  'device.terminal.push_exe': 'تثبيت حزمة (رابط ‎.exe أو ‎.msi)',
  'device.terminal.push_exe_hint': 'ينزّل المشغّل الملف من الرابط ويسلّمه إلى خدمة ScreenTinkerHelper، التي لا تثبّته إلا إذا طابقت بصمة SHA-256 ملف التثبيت الموجود على هذا الخادم في ‎/download/win.',
  'device.terminal.exe_ph': 'https://…/ScreenTinker-Setup-x.y.z.exe',
  'device.terminal.pty_connect': 'اتصال',

  // ---- servers ----
  'servers.connect.connect_btn': 'اتصال',

  // ---- onvif ----
  'onvif.connect': 'اتصال',

  // ---- device ----
  'device.terminal.pty_disconnect': 'قطع الاتصال',

  // ---- canva ----
  'canva.disconnect': 'قطع الاتصال',

  // ---- servers ----
  'servers.disconnect': 'قطع الاتصال',

  // ---- device ----
  'device.terminal.pty_hint': 'طرفية مباشرة على المشغّل. يُسجَّل فتحها وإغلاقها في سجل النشاط، ولا يُسجَّل ما تكتبه. تُغلق تلقائيًا بعد 30 دقيقة من الخمول.',
  'device.terminal.pty_connecting': 'جارٍ الاتصال…',

  // ---- servers ----
  'servers.connecting': 'جارٍ الاتصال…',

  // ---- private_ai ----
  'private_ai.testing': 'جارٍ الاتصال…',

  // ---- device ----
  'device.terminal.pty_closed': 'أُغلقت الجلسة ({reason})',
  'device.terminal.pty_error': 'تعذّر فتح الطرفية: {error}',
  'device.terminal.pty_load_failed': 'تعذّر تحميل مكوّن الطرفية.',
  'device.sysctl.title': 'التحكم بالنظام',
  'device.sysctl.subtitle': 'لا يتطلب وضع مالك الجهاز',
  'device.sysctl.volume': 'مستوى الصوت',

  // ---- slides ----
  'slides.slide.volume': 'مستوى الصوت',

  // ---- queue ----
  'queue.widget.volume': 'مستوى الصوت',

  // ---- curbside ----
  'curbside.widget.volume': 'مستوى الصوت',

  // ---- mixer ----
  'mixer.guest_level': 'مستوى الصوت',

  // ---- device ----
  'device.sysctl.brightness_window': 'السطوع (هذا التطبيق)',
  'device.sysctl.brightness_system': 'سطوع النظام',
  'device.sysctl.sleep': 'السكون بعد',
  'device.sysctl.never': 'أبدًا',

  // ---- data_sources ----
  'data_sources.never_synced': 'أبدًا',

  // ---- enroll ----
  'enroll.expiry_never': 'أبدًا',

  // ---- platform ----
  'platform.cleanup.never': 'أبدًا',

  // ---- device ----
  'device.sysctl.write_hint': 'امنح إذن "إعدادات النظام" من شاشة الإعداد على الجهاز لتتمكن من ضبط السطوع ومهلة السكون للنظام كله. مستوى الصوت وسطوع التطبيق يعملان دون هذا الإذن.',
  'device.click_to_confirm': 'انقر مرة أخرى للتأكيد',
  'device.prompt_new_name': 'أدخل الاسم الجديد:',
  'device.confirm_discard_draft': 'هل تريد تجاهل كل التغييرات غير المنشورة والعودة إلى آخر نسخة منشورة؟',

  // ---- playlist ----
  'playlist.confirm_discard_draft': 'هل تريد تجاهل كل التغييرات غير المنشورة والعودة إلى آخر نسخة منشورة؟',

  // ---- device ----
  'device.failed_load': 'تعذّر تحميل الجهاز',
  'device.no_screenshot': 'لا توجد لقطة شاشة. انقر على "لقطة شاشة" لالتقاط واحدة.',
  'device.live_badge': 'مباشر',

  // ---- content ----
  'content.type_live': 'مباشر',

  // ---- wall ----
  'wall.live': 'مباشر',

  // ---- data_sources ----
  'data_sources.status_live': 'مباشر',

  // ---- history ----
  'history.live': 'مباشر',

  // ---- fresh ----
  'fresh.status.live': 'مباشر',

  // ---- admin ----
  'admin.promo.status_live': 'مباشر',

  // ---- mixer ----
  'mixer.stream_state.live': 'مباشر',

  // ---- device ----
  'device.live_video.toggle': 'تفعيل الفيديو المباشر لهذه الشاشة',
  'device.live_video.hint': 'يعرض بثًا مباشرًا عبر WebRTC في "المعروض الآن" عندما يبث المشغّل. يتطلب أيضًا تفعيل الفيديو المباشر في مساحة العمل وإعداده على الخادم، وإلا تظهر لقطات الشاشة بدلًا منه.',
  'device.ignore_battery.toggle': 'يعمل بالكهرباء مباشرة (تجاهل البطارية)',
  'device.native_video.toggle': 'عرض 4K أصلي (طبقة الفيديو في العتاد)',
  'device.preview_mode.auto': 'تلقائي',

  // ---- widget ----
  'widget.cloud.refresh_ph': 'تلقائي',

  // ---- energy ----
  'energy.country_auto': 'تلقائي',

  // ---- device ----
  'device.preview_mode.manual': 'عند الطلب فقط',
  'device.preview_mode.off': 'متوقف',
  'device.preload.off': 'متوقف',

  // ---- library ----
  'library.inspector.detail_disabled': 'متوقف',

  // ---- settings ----
  'settings.off': 'متوقف',

  // ---- qr ----
  'qr.off': 'متوقف',

  // ---- alerts ----
  'alerts.off': 'متوقف',

  // ---- config_copy ----
  'config_copy.off': 'متوقف',

  // ---- capf ----
  'capf.disabled': 'متوقف',

  // ---- corp ----
  'corp.em.off': 'متوقف',

  // ---- trust ----
  'trust.tel.off': 'متوقف',

  // ---- audience ----
  'audience.state_off': 'متوقف',

  // ---- mixer ----
  'mixer.audio_off': 'متوقف',
  'mixer.stream_state.off': 'متوقف',

  // ---- device ----
  'device.preview_mode.hint': '"تلقائي" يحدّث المعاينة ما دام أحد يفتح صفحة هذه الشاشة، ويعرض الفيديو المباشر حيث يكون مفعّلًا، ويُبقي صفحة الشاشات محدّثة. "عند الطلب فقط" لا يلتقط صورة إلا عند الضغط على "لقطة شاشة"، فيوفّر البيانات ويخفف العبء عن الاتصالات والمشغّلات البطيئة. "متوقف" لا يلتقط أي صورة، وهو مناسب للشاشات التي تعرض ما لا ينبغي أن يراه مستخدمو لوحة التحكم.',
  'device.preview_mode.off_warning': 'الإيقاف يحذف أيضًا الصورة المحفوظة، ويوقف التحقق من هذه الشاشة، ويمنع الصورة في التحكم عن بُعد (وتبقى الأزرار تعمل).',
  'device.preview_mode.off_placeholder': 'المعاينة متوقفة لهذه الشاشة.',
  'device.preview_mode.toast_off': 'المعاينة متوقفة لهذه الشاشة',
  'device.preview_mode.toast_remote_off': 'المعاينة متوقفة لهذه الشاشة، لذا لا تظهر صورة في التحكم عن بُعد. الأزرار ما زالت تعمل.',
  'device.remote_access.remote_toggle': 'السماح بالتحكم عن بُعد (علامة تبويب التحكم)',
  'device.remote_access.remote_hint': 'عند الإيقاف تختفي علامة تبويب التحكم عن بُعد وتُرفض الجلسات واللمسات والأزرار لهذه الشاشة، وتنتهي أي جلسة جارية.',
  'device.remote_access.terminal_toggle': 'السماح بالطرفية (علامة تبويب الطرفية)',
  'device.remote_access.terminal_hint': 'عند الإيقاف يختفي سطر الأوامر والطرفية التفاعلية وتُرفض الأوامر لهذه الشاشة، وتنتهي الجلسات المفتوحة. لا يغيّر هذا سوى مسؤولي مساحة العمل.',
  'device.remote_access.terminal_off': 'الطرفية متوقفة لهذه الشاشة. يمكن لمسؤول مساحة العمل تفعيلها من الإعدادات في علامة تبويب المعلومات.',
  'device.toast.remote_disabled': 'التحكم عن بُعد متوقف لهذه الشاشة',
  'device.native_video.hint': 'يستخدم طبقة الفيديو في عتاد الشاشة لعرض الفيديو بملء الشاشة على أجهزة Android المدعومة، ويحوّل الصور المحلية الأكبر من 1080p إلى فيديو H.264 متكرر. هكذا تظهر مقاطع وصور 4K بدقتها الكاملة على الأجهزة التي تعمل واجهتها بدقة أقل (مثل Chromecast with Google TV ومعظم أجهزة TV stick). إذا ظهرت في معلومات الشاشة دقة واجهة أقل بجانب دقة الشاشة، مثل 3840x2160 (UI 1920x1080)، فقد يحل هذا الإعداد المشكلة. تظهر العناصر المعروضة بهذه الطريقة وتختفي دون تأثيرات انتقال، وتبدو سوداء في لقطات الشاشة. أما الشاشات المدوّرة وجدران الفيديو والتخطيطات ذات المناطق فتبقى على الطريقة المعتادة.',
  'device.h264_copies.toggle': 'عرض فيديوهات AV1 وVP9 وHEVC من نسخة H.264',
  'device.h264_copies.hint': 'للمشغّلات التي لا تستطيع فك هذه الصيغ، مثل بعض أجهزة Android TV التي تعرض فيديو YouTube بدقة 1080p (AV1) كشاشة سوداء. ينشئ الخادم نسخة H.264 من كل فيديو لهذه الشاشة ويرسلها عندما تجهز، ويرسل الأصل حتى ذلك الحين. تستهلك النسخ معالج الخادم وتُحسب من الحد الشهري لنسخ الفيديو.',
  'device.webview2.toggle': 'عرض محتوى الويب عبر Microsoft Edge WebView2 (يشغّل بث YouTube المباشر)',
  'device.webview2.hint': 'لمشغّل Windows فقط، ومتوقف افتراضيًا. تستخدم عناصر YouTube وحزم HTML وصفحات الويب بملء الشاشة محرك WebView2 المرفق مع Windows، وهو يدعم H.264. أما المناطق والشرائح والأدوات فتبقى على المحرك المدمج. إذا كان WebView2 غير موجود أو تعطّل، يعود المشغّل إلى المحرك المدمج وتبقى الملاحظة ظاهرة ضمن "إمكانات المشغّل".',
  'device.h264_copies.reported': 'يُبلغ هذا المشغّل أنه لا يستطيع فك {codecs}، لذا يحصل على نسخ H.264 من تلك الفيديوهات حتى عند إيقاف هذا الخيار.',
  'device.ignore_battery.hint': 'للتلفازات والشاشات التي لا بطارية فيها لكن لوحتها تُبلغ عن مستوى وهمي (مثل "42%، قيد الشحن" دائمًا). يُفرغ قراءة البطارية لتظهر الشاشة كأنها تعمل بالكهرباء في كل مكان، بما في ذلك التنبيهات. اتركه متوقفًا للأجهزة التي تعمل ببطارية فعلًا.',
  'device.no_screenshot_unsupported': 'لا يستطيع هذا المشغّل التقاط صورة لشاشته.',
  'device.no_content_assigned': 'لا يوجد محتوى معيّن',
  'device.playlist.empty_title': 'لا يوجد محتوى معيّن',
  'device.now_playing_id': 'يُعرض: {id}',
  'device.playlist_count_one': 'عنصر واحد في قائمة التشغيل',
  'device.playlist_count_other': '{n} عنصر في قائمة التشغيل',
  'device.playlist_count_two': 'عنصران في قائمة التشغيل',
  'device.playlist_count_few': '{n} عناصر في قائمة التشغيل',
  'device.playlist_count_many': '{n} عنصرًا في قائمة التشغيل',
  'device.tab.now_playing': 'المعروض الآن',
  'device.tab.now_playing_tip': 'لقطة حية لما يعرضه هذا الجهاز الآن.',
  'device.tab.playlist': 'قائمة التشغيل',
  'device.playlist.label': 'قائمة التشغيل',
  'device.readopt.summary_playlist': 'قائمة التشغيل',

  // ---- playlist ----
  'playlist.item_nested': 'قائمة التشغيل',

  // ---- library ----
  'library.playlist.legend': 'قائمة التشغيل',

  // ---- schedule ----
  'schedule.compose_playlist': 'قائمة التشغيل',

  // ---- wall ----
  'wall.playlist': 'قائمة التشغيل',

  // ---- review ----
  'review.type.playlist': 'قائمة التشغيل',

  // ---- config_copy ----
  'config_copy.field.playlist_id': 'قائمة التشغيل',

  // ---- auto ----
  'auto.f.playlist': 'قائمة التشغيل',

  // ---- social ----
  'social.src_playlist': 'قائمة التشغيل',

  // ---- corp ----
  'corp.where.col_playlist': 'قائمة التشغيل',

  // ---- exp ----
  'exp.f.playlist': 'قائمة التشغيل',

  // ---- noc ----
  'noc.col.playlist': 'قائمة التشغيل',

  // ---- device ----
  'device.tab.playlist_tip': 'المحتوى المعيّن لهذا الجهاز. اسحب العناصر لترتيبها، وأضف وسائط أو أدوات أو صفحات كشك.',
  'device.tab.info': 'معلومات الجهاز',
  'device.tab.info_tip': 'بيانات العتاد، وإعدادات الاتجاه، والملاحظات، وأوامر الجهاز.',
  'device.tab.remote': 'التحكم عن بُعد',

  // ---- billing ----
  'billing.feat.remote_control': 'التحكم عن بُعد',

  // ---- device ----
  'device.tab.remote_tip': 'شاهد شاشة الجهاز مباشرة وأرسل إليها ضغطات الأزرار. يعمل مع تطبيق Android ومشغّل الويب.',
  'device.tab.controls': 'التحكم',
  'device.tab.controls_tip': 'الصوت والسطوع ومهلة السكون، دون الحاجة إلى وضع مالك الجهاز. يتطلب سطوع النظام والسكون منح إذن "إعدادات النظام" على الشاشة (أو وضع مالك الجهاز).',
  'device.tab.terminal': 'الطرفية',
  'device.tab.terminal_tip': 'سطر أوامر بصلاحية مالك الجهاز (يعمل بمعرّف التطبيق) مع إمكانية إرسال ملف APK، وأوامر جاهزة للتشخيص السريع.',
  'device.terminal.welcome': 'سطر أوامر ScreenTinker، يعمل بمعرّف التطبيق (وليس root). اكتب أمرًا أو اضغط على أحد الأوامر الجاهزة.',
  'device.terminal.placeholder': 'أمر، مثل getprop ro.product.model',
  'device.terminal.run': 'تنفيذ',
  'device.owner_tools.run': 'تنفيذ',
  'device.terminal.clear': 'مسح',
  'device.debug.clear': 'مسح',
  'device.form.location_clear': 'مسح',

  // ---- library ----
  'library.upload.clear': 'مسح',

  // ---- auto ----
  'auto.op.clear': 'مسح',

  // ---- forecast ----
  'forecast.weather.clear': 'مسح',

  // ---- player_debug ----
  'player_debug.clear': 'مسح',

  // ---- device ----
  'device.terminal.uid_note': 'يعمل بمعرّف التطبيق (untrusted_app) وليس root، فوضع مالك الجهاز لا يمنح سطر أوامر بصلاحيات أعلى. يمنع النظام هنا أوامر dumpsys وsettings وip وbattery، وتجد عنوان IP والبطارية في علامة تبويب المعلومات كما يُبلغ عنهما التطبيق.',
  'device.terminal.push_apk': 'إرسال ملف APK',
  'device.terminal.push_apk_hint': 'ينزّل الملف من الرابط ويثبّته بصمت (وضع مالك الجهاز). يقبل أي مفتاح توقيع، وليس مفتاحنا فقط.',
  'device.terminal.preset.device_info': 'معلومات الجهاز',
  'device.terminal.preset.build': 'إصدار البناء',
  'device.terminal.preset.memory': 'الذاكرة',

  // ---- platform ----
  'platform.host.memory': 'الذاكرة',

  // ---- noc ----
  'noc.col.memory': 'الذاكرة',

  // ---- device ----
  'device.terminal.preset.cpu': 'المعالج',

  // ---- platform ----
  'platform.host.cpu': 'المعالج',

  // ---- noc ----
  'noc.col.cpu': 'المعالج',

  // ---- device ----
  'device.terminal.preset.storage': 'التخزين',
  'device.info.storage': 'التخزين',

  // ---- admin ----
  'admin.plan.storage': 'التخزين',
  'admin.col.storage': 'التخزين',

  // ---- billing ----
  'billing.storage': 'التخزين',

  // ---- device ----
  'device.terminal.preset.uptime': 'مدة التشغيل',
  'device.info.uptime': 'مدة التشغيل',

  // ---- report ----
  'report.uptime.uptime': 'مدة التشغيل',

  // ---- device ----
  'device.terminal.preset.date_tz': 'التاريخ والمنطقة الزمنية',
  'device.terminal.preset.display': 'الشاشة',

  // ---- wall ----
  'wall.display_fallback': 'الشاشة',

  // ---- device ----
  'device.terminal.preset.third_party_apps': 'تطبيقات خارجية',
  'device.terminal.preset.props': 'خصائص النظام',
  'device.terminal.preset.whoami': 'المستخدم الحالي',
  'device.terminal.preset.system': 'النظام',

  // ---- admin ----
  'admin.system': 'النظام',

  // ---- platform ----
  'platform.tab.system': 'النظام',
  'platform.system.title': 'النظام',

  // ---- device ----
  'device.terminal.preset.model': 'الطراز',
  'device.info.hardware_model': 'الطراز',

  // ---- settings ----
  'settings.credits.col_model': 'النموذج',

  // ---- designer ----
  'designer.ai.model': 'النموذج',

  // ---- energy ----
  'energy.col.model': 'الطراز',

  // ---- device ----
  'device.terminal.preset.soc_temp': 'حرارة المعالج',
  'device.terminal.preset.throttled': 'خنق الأداء',
  'device.terminal.preset.network': 'الشبكة',

  // ---- signs ----
  'signs.sample.wifi.network_label': 'الشبكة',

  // ---- social ----
  'social.f_network': 'الشبكة',

  // ---- trust ----
  'trust.out.col.network': 'الشبكة',

  // ---- device ----
  'device.terminal.preset.player_status': 'حالة المشغّل',
  'device.terminal.preset.player_log': 'سجل المشغّل',
  'device.terminal.preset.power': 'الطاقة',
  'device.remote.power': 'الطاقة',
  'device.terminal.preset.helper_service': 'الخدمة المساعدة',
  'device.terminal.preset.player_process': 'عملية المشغّل',
  'device.terminal.preset.player_events': 'أحداث المشغّل',
  'device.terminal.echo_install': 'تثبيت حزمة ← {url}',
  'device.terminal.echo_push_apk': 'إرسال apk ← {url} (يُثبَّت بصمت في وضع مالك الجهاز)',
  'device.draft.banner_title': 'تغييرات غير منشورة',

  // ---- playlist ----
  'playlist.draft.banner_title': 'تغييرات غير منشورة',

  // ---- corp ----
  'corp.status.changes': 'تغييرات غير منشورة',

  // ---- device ----
  'device.draft.devices_showing_published': 'ما زالت الأجهزة تعرض آخر نسخة منشورة.',

  // ---- playlist ----
  'playlist.draft.devices_showing_published': 'ما زالت الأجهزة تعرض آخر نسخة منشورة.',

  // ---- device ----
  'device.draft.never_published': 'لم تُنشر قائمة التشغيل هذه من قبل. لن تعرض الأجهزة شيئًا حتى تنشرها.',

  // ---- playlist ----
  'playlist.draft.never_published': 'لم تُنشر قائمة التشغيل هذه من قبل. لن تعرض الأجهزة شيئًا حتى تنشرها.',

  // ---- device ----
  'device.draft.notice_published': 'تواصل هذه الشاشة عرض آخر نسخة منشورة حتى تنشر التغييرات.',
  'device.draft.review_publish': 'مراجعة ونشر',
  'device.draft.discard': 'تجاهل',

  // ---- library ----
  'library.add.discard_yes': 'تجاهل',

  // ---- device ----
  'device.draft.publish': 'نشر',

  // ---- playlist ----
  'playlist.draft.publish': 'نشر',

  // ---- wall ----
  'wall.zones_publish': 'نشر',

  // ---- device ----
  'device.draft.publishing': 'جارٍ النشر...',

  // ---- playlist ----
  'playlist.draft.publishing': 'جارٍ النشر...',

  // ---- migrate ----
  'migrate.phase.publishing': 'جارٍ النشر...',

  // ---- device ----
  'device.layout.label': 'تخطيط الشاشة',
  'device.layout.fullscreen_default': 'ملء الشاشة (افتراضي)',
  'device.layout.zones_count_one': '{name} (منطقة واحدة)',
  'device.layout.zones_count_other': '{name} ({n} منطقة)',
  'device.layout.zones_count_two': '{name} (منطقتان)',
  'device.layout.zones_count_few': '{name} ({n} مناطق)',
  'device.layout.template_zones_count_one': '[قالب] {name} (منطقة واحدة)',
  'device.layout.template_zones_count_other': '[قالب] {name} ({n} منطقة)',
  'device.layout.template_zones_count_two': '[قالب] {name} (منطقتان)',
  'device.layout.template_zones_count_few': '[قالب] {name} ({n} مناطق)',
  'device.layout.apply': 'تطبيق',
  'device.ctl.media_storage_apply': 'تطبيق',
  'device.readopt.apply': 'تطبيق',

  // ---- playlist ----
  'playlist.bulk.apply': 'تطبيق',

  // ---- library ----
  'library.tag.ok': 'تطبيق',

  // ---- player_debug ----
  'player_debug.apply': 'تطبيق',

  // ---- device ----
  'device.playlist.no_playlist': 'بلا قائمة تشغيل',

  // ---- wall ----
  'wall.no_playlist': 'بلا قائمة تشغيل',

  // ---- device ----
  'device.preload.label': 'تحميل العنصر التالي مسبقًا',

  // ---- config_copy ----
  'config_copy.field.preload_mode': 'تحميل العنصر التالي مسبقًا',

  // ---- device ----
  'device.preload.standard': 'قياسي (كما كان)',
  'device.preload.standard_is': 'قياسي (على هذه الشاشة: {mode})',
  'device.preload.images': 'الصور فقط',
  'device.preload.all': 'الصور والفيديوهات',
  'device.preload.effective': 'هذه الشاشة تحمّل مسبقًا الآن: {mode}، وهو أقل مما اخترته. إما أنها ضمن جدار فيديو أو مجموعة متزامنة أو مناطق، أو لا تستطيع تجهيز فيديو ثانٍ، أو لم تطبّق الإعداد الجديد بعد.',
  'device.preload.hint': 'يجهّز العنصر التالي أثناء عرض الحالي ليكون الانتقال فوريًا. "الصور فقط" يجهّز الشريحة التالية أيضًا، وتُظهر فيديوهاتها أول إطار حتى تبدأ. "الصور والفيديوهات" يحمّل الفيديو التالي أيضًا ويحتاج إلى أكبر قدر من الذاكرة. يُطبَّق ما تختاره كما هو، لذا لا تختره على جهاز بذاكرة أقل من 2 جيجابايت إلا إذا بقي العرض سلسًا. "قياسي" يُبقي سلوك المشغّل السابق.',
  'device.playlist.inherited_from': 'موروثة من {name}',
  'device.playlist.inherited_generic': 'موروثة',
  'device.playlist.overridden': 'محددة لهذه الشاشة',
  'device.playlist.overridden_tip': 'لهذه الشاشة قائمة تشغيل خاصة، فلن تغيّرها مجموعتها أو جدارها.',
  'device.playlist.inherited_tip': 'تتبع هذه الشاشة {name}. أي تغيير في قائمة التشغيل تلك يغيّر هذه الشاشة.',
  'device.playlist.revert': 'استخدام الموروثة',
  'device.playlist.revert_tip': 'إلغاء القائمة الخاصة والعودة إلى القائمة التي ترثها هذه الشاشة.',
  'device.toast.playlist_reverted': 'عادت الشاشة إلى قائمة التشغيل الموروثة',
  'device.playlist.copy_to_btn': 'نسخ إلى...',
  'device.playlist.add_content_btn': 'إضافة محتوى',
  'device.playlist.empty_desc': 'أضف محتوى من مكتبتك إلى قائمة تشغيل هذه الشاشة.',
  'device.liveness.healthy': 'سليمة',
  'device.liveness.degraded': 'تعيد الاتصال',

  // ---- mixer ----
  'mixer.stream_state.reconnecting': 'تعيد الاتصال',

  // ---- device ----
  'device.exit.crashed': 'تعطّل',
  'device.exit.clean': 'إغلاق سليم',
  'device.exit.clean_besteffort': 'إغلاق سليم (على الأرجح)',
  'device.exit.silent': 'صامت (بلا إشارة)',
  'device.exit.silent_short': 'صامت',
  'device.exit.crashed.tip': 'سجّل التطبيق عطلًا قبل توقفه، أي أن الخلل من جهتنا.',
  'device.exit.clean.tip': 'وصلت إشارة إغلاق منظم، أي أن التطبيق أُغلق بشكل سليم.',
  'device.exit.clean_besteffort.tip': 'أُبلغ عن إغلاق منظم، لكن إشارة هذه المنصة غير مضمونة: محتمل وليس مؤكدًا.',
  'device.exit.silent.tip': 'لم تصل أي إشارة إغلاق، أي أن التوقف جاء من الخارج: انقطاع كهرباء، أو سقوط الشبكة، أو إيقاف إجباري، أو إيقاف من نظام MDM.',
  'device.info.status': 'الحالة',

  // ---- playlist ----
  'playlist.lib.filter_status': 'الحالة',

  // ---- library ----
  'library.col.status': 'الحالة',
  'library.filter.status_label': 'الحالة',

  // ---- schedule ----
  'schedule.lib.col_status': 'الحالة',

  // ---- templates ----
  'templates.filter_status': 'الحالة',
  'templates.col_status': 'الحالة',

  // ---- auto ----
  'auto.col.status': 'الحالة',

  // ---- os_updates ----
  'os_updates.col.status': 'الحالة',

  // ---- admin ----
  'admin.status': 'الحالة',
  'admin.plugins.col_status': 'الحالة',

  // ---- platform ----
  'platform.rollouts.col.status': 'الحالة',

  // ---- trust ----
  'trust.exp.col.status': 'الحالة',

  // ---- imp ----
  'imp.screens.col.status': 'الحالة',

  // ---- device ----
  'device.info.ip_address': 'عنوان IP',
  'device.info.local_ip': 'عنوان IP المحلي',
  'device.info.local_ip6': 'عنوان IPv6 المحلي',
  'device.info.wifi_needs_location': 'يحتاج إلى إذن الموقع',
  'device.info.battery': 'البطارية',
  'device.info.size_free': 'المتاح {size}',
  'device.info.battery_charging': 'قيد الشحن',
  'device.info.battery_charging_pct': '{level}% (قيد الشحن)',
  'device.info.battery_mains': 'الكهرباء (USB)',
  'device.info.battery_mains_pct': '{level}% (بالكهرباء)',
  'device.info.player_storage': 'تخزين المشغّل',
  'device.info.os_version': 'إصدار نظام التشغيل',
  'device.info.serial': 'الرقم التسلسلي',
  'device.info.edid_serial': 'الرقم التسلسلي',
  'device.info.temperature': 'درجة الحرارة',

  // ---- playlist ----
  'playlist.condition.wx_temperature': 'درجة الحرارة',

  // ---- data_sources ----
  'data_sources.weather_var_temperature': 'درجة الحرارة',

  // ---- a11y ----
  'a11y.part.temperature': 'درجة الحرارة',

  // ---- device ----
  'device.info.edid': 'بيانات EDID للشاشة',
  'device.info.edid_preferred': 'الوضع المفضّل',
  'device.info.edid_made': 'تاريخ التصنيع',
  'device.info.edid_product': 'المنتج',
  'device.info.edid_checksum_bad': 'المجموع الاختباري لبيانات EDID غير صحيح، وقد يكون في الشاشة أو الكابل عطل',
  'device.info.attached_display': 'الشاشة الموصولة',
  'device.info.video_mode': 'وضع الفيديو',
  'device.info.output_n': '(المخرج {n})',
  'device.info.player_type': 'نوع المشغّل',
  'device.info.offline_cache': 'التخزين دون اتصال',
  'device.info.offline_cache_tip': 'مقدار ما تحتفظ به الشاشة نفسها من وسائطها، لتواصل العرض إذا انقطعت الشبكة أو توقف الخادم. يُبلغ عنه مشغّل الويب (وكذلك LG webOS وTizen وBrightSign).',
  'device.info.offline_cache_ready': '{ready} من {wanted} من الملفات جاهزة دون اتصال ({size})',
  'device.info.offline_cache_partial': '{n} قيد التنزيل ({size} حتى الآن)',
  'device.info.offline_cache_quota': 'تخزين المتصفح: استُخدم {used} من {quota}',
  'device.info.offline_cache_error': 'آخر خطأ: {name}',
  'device.info.offline_cache_not_persisted': 'قد يمسح المتصفح هذا التخزين عندما تقل المساحة',
  'device.info.roku_player': 'مشغّل Roku',
  'device.info.brightsign_player': 'BrightSign',
  'device.info.linux_player': 'Raspberry Pi / Linux (تطبيق أصلي)',
  'device.info.windows_player': 'Windows (تطبيق أصلي)',
  'device.info.embedded_player': 'شاشة مدمجة (MCU)',
  'device.info.reterminal_sticky_player': 'Seeed reTerminal Sticky (ورق إلكتروني)',
  'device.info.wifi': 'Wi-Fi',
  'device.info.android_version': 'إصدار Android',
  'device.info.app_version': 'إصدار التطبيق',
  'device.pin.rotate': 'تبديل',
  'device.trigcfg.rotate': 'تبديل',
  'device.pin.set': 'تعيين…',
  'device.pin.rotate_confirm': 'هل تريد إنشاء رمز PIN جديد لإعدادات هذه الشاشة؟ يتوقف الرمز الحالي عن العمل فورًا.',
  'device.pin.set_prompt': 'رمز PIN جديد من 6 أرقام للإعدادات',
  'device.pin.updated_live': 'تم تحديث رمز PIN ووصل إلى الشاشة',
  'device.pin.updated_offline': 'تم حفظ رمز PIN، وستحصل عليه الشاشة عند عودة اتصالها',
  'device.pin.failed': 'تعذّر تحديث رمز PIN',
  'device.tab.webplayer': 'مشغّل الويب',
  'device.tab.webplayer_tip': 'رابط يعرّف هذه الشاشة، للمشغّلات التي تفقد بياناتها عند إعادة التشغيل.',
  'device.enrol.label': 'رابط مشغّل الويب',
  'device.enrol.hint': 'للمشغّلات التي تفقد بياناتها عند إعادة التشغيل، مثل مصدر متصفح في vMix أو كشك يُعاد ضبطه. يعرّف هذا الرابط الشاشة، فتعود هي نفسها بدلًا من إقرانها كشاشة جديدة.',
  'device.enrol.roll': 'رابط جديد',
  'device.enrol.warning': 'عامله ككلمة مرور: كل من لديه الرابط يمكنه أن يحل محل هذه الشاشة. إذا تسرّب، فاضغط على "رابط جديد" وحدّث المشغّل.',
  'device.enrol.created': 'تم إنشاء رابط المشغّل',
  'device.enrol.rolled': 'تم إنشاء رابط جديد. حدّث المشغّل، فالرابط القديم لم يعد يعمل',
  'device.enrol.copied': 'تم نسخ الرابط',
  'device.enrol.copy_failed': 'تعذّر النسخ. حدد النص وانسخه يدويًا',
  'device.enrol.confirm_roll': 'هل تريد إنشاء رابط جديد؟ سيتوقف الحالي عن العمل، ويجب تحديث أي مشغّل يستخدمه.',
  'device.view.title': 'المشاهدة فقط',
  'device.view.hint': 'دع الآخرين يشاهدون ما تعرضه هذه الشاشة من أي متصفح، دون إقران ودون أي تحكم. المشاهدون ليسوا شاشات: لا يُحسبون من خطتك ولا يظهرون في قائمة الشاشات.',
  'device.view.enable': 'السماح بالمشاهدة فقط',
  'device.view.status_on': 'المشاهدة مفعّلة لهذه الشاشة.',
  'device.view.status_off': 'المشاهدة متوقفة لهذه الشاشة.',
  'device.view.admin_only': 'لا يغيّر هذا سوى مسؤولي مساحة العمل.',
  'device.view.link': 'رابط المشاركة',
  'device.view.link_hint': 'كل من لديه هذا الرابط يمكنه مشاهدة هذه الشاشة، ولا يرى أي شيء آخر من مساحة العمل.',
  'device.view.audio_guide': 'الدليل الصوتي (رمز QR للزوار)',
  'device.view.audio_guide_hint': 'اطبع رمز QR هذا أو اعرضه قرب الشاشة. يمسحه الزوار ليسمعوا التعليق الصوتي على هواتفهم بلغتهم، متزامنًا مع الفيديو.',
  'device.view.regenerate': 'إنشاء رابط جديد',
  'device.view.confirm_regenerate': 'هل تريد إنشاء رابط جديد؟ يتوقف الحالي عن العمل فورًا، وينقطع كل من يشاهد من خلاله.',
  'device.view.regenerated': 'تم إنشاء رابط جديد، والقديم لم يعد يعمل',
  'device.view.copied': 'تم نسخ الرابط',

  // ---- creq ----
  'creq.form.copied': 'تم نسخ الرابط',

  // ---- device ----
  'device.view.copy_failed': 'تعذّر النسخ. حدد الرابط وانسخه يدويًا',
  'device.view.networks': 'الشبكات المسموح بها (اختياري)',
  'device.view.networks_hint': 'يمكن للأجهزة على هذه الشبكات فتح العنوان أدناه دون الرابط. نطاق واحد في كل سطر، مثل 192.168.1.0/24.',
  'device.view.networks_save': 'حفظ الشبكات',
  'device.view.networks_saved': 'تم حفظ الشبكات',
  'device.view.network_url': 'العنوان للشبكات المسموح بها',
  'device.view.proxy_note': 'هل الخادم خلف وكيل عكسي (reverse proxy)؟ اضبط VIEW_TRUSTED_PROXIES على الخادم، وإلا سيبدو أن كل المشاهدين قادمون من الوكيل.',
  'device.view.turned_on': 'تم تفعيل المشاهدة',
  'device.view.turned_off': 'تم إيقاف المشاهدة، وانقطع المشاهدون الحاليون',
  'device.info.settings_pin': 'رمز PIN للإعدادات',
  'device.info.settings_pin_hint': 'قائمة الإعدادات على الجهاز (زر الرجوع مرتين)',
  'device.info.screen_resolution': 'دقة الشاشة',
  'device.info.ram': 'الذاكرة',
  'device.info.cpu_usage': 'استخدام المعالج',
  'device.timeline.title': 'سجل التشغيل (آخر 24 ساعة)',
  'device.timeline.h24_ago': 'قبل 24 س',
  'device.timeline.now': 'الآن',

  // ---- forecast ----
  'forecast.quick.now': 'الآن',

  // ---- device ----
  'device.timeline.online': 'متصلة',

  // ---- config_copy ----
  'config_copy.online': 'متصلة',

  // ---- os_updates ----
  'os_updates.status.online': 'متصلة',

  // ---- servers ----
  'servers.status.live': 'متصل',

  // ---- sitecache ----
  'sitecache.status_online': 'متصل',

  // ---- device ----
  'device.timeline.no_data': 'لا توجد بيانات',

  // ---- report ----
  'report.no_data': 'لا توجد بيانات',

  // ---- device ----
  'device.timeline.uptime_pct_tracked': 'نسبة التشغيل {pct}% (خلال {n} د مسجّلة)',
  'device.timeline.uptime_pct_no_data': 'نسبة التشغيل {pct}% (لا توجد بيانات)',
  'device.incidents.title': 'الحوادث الأخيرة',
  'device.incidents.none': 'لم تُسجَّل أي حوادث',
  'device.incidents.down_for': 'توقفت {dur}',
  'device.event.network': 'مشكلة في الشبكة',
  'device.event.server_down': 'تعذّر الوصول إلى خادمنا',
  'device.event.no_internet': 'لا يوجد إنترنت (الراوتر أو مزوّد الخدمة)',
  'device.event.transport_close': 'انقطع الاتصال',
  'device.event.ping_timeout': 'لا استجابة (تعثّر الشبكة)',
  'device.event.transport_error': 'خطأ في الاتصال',
  'device.event.heartbeat_timeout': 'توقفت عن الإبلاغ',
  'device.event.reboot': 'أُعيد تشغيل الجهاز',
  'device.event.crash': 'تعطّل التطبيق',
  'device.event.app_error': 'خطأ في التطبيق',
  'device.event.app_closed': 'أُغلق التطبيق',
  'device.event.display_off': 'إطفاء الشاشة / السكون',
  'device.event.unstable': 'اتصال غير مستقر',
  'device.incidents.quiet_summary': 'آخر 24 س، ولا تُحسب ضمن الحوادث: {brief} من الانقطاعات القصيرة (أقل من دقيقة)، و{maint} بسبب صيانة خادم ScreenTinker.',
  'device.event.display_on': 'تشغيل الشاشة',

  // ---- power ----
  'power.state.on': 'الشاشة تعمل',

  // ---- device ----
  'device.event.upgrade': 'تمت الترقية',
  'device.event.silent': 'سبب غير معروف',
  'device.event.offline': 'انقطع اتصالها',
  'device.event.online': 'عاد اتصالها',
  'device.form.orientation_label': 'الاتجاه والتدوير',
  'device.form.background_label': 'لون الخلفية',

  // ---- config_copy ----
  'config_copy.field.background_color': 'لون الخلفية',

  // ---- device ----
  'device.form.background_reset': 'استخدام الافتراضي',
  'device.form.background_hint': 'يظهر خلف المحتوى الذي لا يملأ الشاشة. الافتراضي أسود.',
  'device.form.orientation.landscape': 'أفقي (0°)',
  'device.form.orientation.portrait': 'عمودي (90° مع عقارب الساعة)',
  'device.form.orientation.landscape_flipped': 'أفقي مقلوب (180°)',
  'device.form.orientation.portrait_flipped': 'عمودي مقلوب (270° مع عقارب الساعة)',
  'device.form.default_content_label': 'المحتوى الافتراضي',
  'device.form.default_content_none': 'بلا (إظهار "بالانتظار...")',
  'device.form.notes_label': 'ملاحظات',

  // ---- creq ----
  'creq.notes': 'ملاحظات',

  // ---- config_copy ----
  'config_copy.field.notes': 'ملاحظات',

  // ---- device ----
  'device.form.notes_placeholder': 'المكان، وتفاصيل التركيب، وغيرها',
  'device.debug.toggle': 'سجل تصحيح الأخطاء (مباشر)',
  'device.debug.hint': 'يعرض سجل هذه الشاشة لحظة بلحظة، مع ما خزّنته قبل فتحه. يتوقف عند مغادرة هذه الصفحة، وعلى الجهاز نفسه بعد 30 دقيقة.',
  'device.debug.freeze': 'تجميد',
  'device.debug.resume': 'استئناف',

  // ---- library ----
  'library.upload.resume_yes': 'استئناف',

  // ---- cloud_folders ----
  'cloud_folders.resume': 'استئناف',

  // ---- platform ----
  'platform.rollouts.act.resume': 'استئناف',

  // ---- migrate ----
  'migrate.resume': 'استئناف',

  // ---- device ----
  'device.debug.held': 'مجمّد، الأسطر الجديدة بالانتظار: {n}',
  'device.debug.held_max': 'مجمّد، بالانتظار: {n} (تُحذف الأقدم الآن)',
  'device.debug.copied': 'تم نسخ الأسطر إلى الحافظة ({n})',
  'device.debug.copy_empty': 'لا يوجد شيء لنسخه بعد',
  'device.debug.copy_failed': 'تعذّر الوصول إلى الحافظة. حدد السجل وانسخه يدويًا',
  'device.ota.toggle': 'التحديث الذاتي (OTA)',
  'device.ota.beta': 'قبول الإصدارات التجريبية',
  'device.ota.beta_hint': 'ينقل هذه الشاشة إلى قناة الإصدارات التجريبية: تحصل على الإصدار التجريبي إن كان منشورًا على الخادم، وتحتفظ به بدلًا من إعادتها إلى الإصدار الحالي. ألغِ التحديد للعودة إلى الإصدار المستقر. لا تأثير له إذا لم يُنشر إصدار تجريبي.',
  'device.ota.hint': 'عند الإيقاف لا يُعرض على هذا الجهاز أي تحديث، ويتولى تحديثه نظام MDM أو المشغّل المسؤول. أوقفه للشاشات المُدارة عبر MDM (مثل Pivot/MAXHUB) حتى لا يُظهر التطبيق نافذة التثبيت.',
  'device.reboot_schedule.label': 'إعادة تشغيل ليلية',
  'device.reboot_schedule.hint': 'إعادة تشغيل هذه الشاشة مرة يوميًا في هذا الوقت بتوقيت الجهاز (اتركه فارغًا للإيقاف). تفيد إعادة التشغيل الليلية في تفريغ الذاكرة وضبط الساعة. تتم بصمت في وضع مالك الجهاز، ولا تأثير لها على الأجهزة التي لا تستطيع إعادة تشغيل نفسها.',
  'device.health.title': 'صحة الجهاز',
  'device.tab.health': 'الصحة',
  'device.health.needs_attention': 'تحتاج إلى انتباه',

  // ---- a11y ----
  'a11y.issues': 'تحتاج إلى انتباه',

  // ---- device ----
  'device.tab.health_tip': 'المشكلات التي تُبلغ عنها هذه الشاشة: الطاقة، وتحديثات النظام المعلّقة، وقِدم تصحيحات الأمان، ومساحة القرص، والحرارة.',
  'device.health.policy_where': 'يمكنك تغييره من معلومات الجهاز ثم الإعدادات.',
  'device.health.all_good': 'لم تُبلغ عن أي مشكلات.',
  'device.health.waiting': 'بانتظار أول تقرير صحة من هذه الشاشة (ترسله بعد نحو 90 ثانية من بدء تشغيلها).',
  'device.health.kernel': 'النواة {v}',
  'device.health.checked': 'آخر فحص {when}',
  'device.health.check_now': 'الفحص الآن',

  // ---- templates ----
  'templates.check_now': 'الفحص الآن',

  // ---- capf ----
  'capf.check_now': 'الفحص الآن',

  // ---- sv ----
  'sv.check_now': 'الفحص الآن',

  // ---- device ----
  'device.health.install_security': 'تثبيت تحديثات الأمان',

  // ---- os_updates ----
  'os_updates.policy.security': 'تثبيت تحديثات الأمان',

  // ---- device ----
  'device.health.install_all': 'تثبيت كل التحديثات',

  // ---- os_updates ----
  'os_updates.policy.all': 'تثبيت كل التحديثات',

  // ---- device ----
  'device.health.confirm_install.security': 'هل تريد تثبيت تحديثات الأمان المعلّقة على "{name}" الآن؟ تواصل الشاشة العرض أثناء التثبيت، ثم تُعيد التشغيل إذا لزم الأمر.',
  'device.health.confirm_install.all': 'هل تريد تثبيت كل تحديثات نظام التشغيل المعلّقة على "{name}" الآن؟ قد يستغرق ذلك وقتًا إذا كانت كثيرة. تواصل الشاشة العرض أثناء التثبيت، ثم تُعيد التشغيل إذا لزم الأمر.',
  'device.health.toast.checking': 'جارٍ البحث عن تحديثات النظام. سيظهر التقرير هنا عند وصوله.',
  'device.health.toast.installing': 'بدأ تحديث نظام التشغيل. ستظهر النتيجة هنا بعد انتهائه (وبعد إعادة التشغيل إن لزمت).',
  'device.health.mode.security': 'تحديثات الأمان',
  'device.health.mode.all': 'كل التحديثات',
  'device.health.last_upgrade.running': 'تحديث نظام التشغيل ({mode}) جارٍ منذ {when}.',
  'device.health.last_upgrade.done': 'آخر تحديث لنظام التشغيل ({mode}): عدد الحزم {count}، {when}.',
  'device.health.last_upgrade.failed': 'فشل آخر تحديث لنظام التشغيل ({mode})، {when}.',
  'device.health.last_upgrade.rebooted': 'أُعيد التشغيل بعده.',
  'device.health.w.undervoltage_now': 'الجهد الكهربائي منخفض الآن: مزوّد الطاقة ضعيف. توقع تقطعًا وبطئًا، واستخدم مزوّد الطاقة الأصلي.',
  'device.health.w.undervoltage_seen': 'حدث انخفاض في الجهد الكهربائي منذ آخر تشغيل. قد يكون مزوّد الطاقة أو الكابل ضعيفًا.',
  'device.health.w.throttled_now': 'يخفّض المعالج سرعته الآن (بسبب الحرارة أو الطاقة)، وقد يتقطع العرض.',
  'device.health.w.low_power_standby': 'وضع الاستعداد منخفض الطاقة مفعّل (وضع الطاقة "Optimized" في Google TV). تنقطع الشاشة عن الشبكة أثناء سكونها، فتختفي من لوحة التحكم ليلًا ولا يمكن الوصول إليها حتى تعمل. أوقفه من Settings > System > Power & energy، أو عبر adb: ‏settings put global low_power_standby_enabled 0.',
  'device.health.w.os_upgrade_failed': 'فشل آخر تحديث لنظام التشغيل (رمز الخروج {code}). راجع سجل الشاشة أو أعد التحديث.',
  'device.health.w.reboot_required': 'يلزم إعادة التشغيل لإكمال تثبيت تحديثات النظام.',
  'device.health.w.os_security_updates': 'تحديثات الأمان المعلّقة: {count} (من إجمالي {total} من تحديثات النظام).',
  'device.health.w.os_updates': 'تحديثات النظام المعلّقة: {count}.',
  'device.health.w.low_disk': 'مساحة القرص منخفضة: المتاح {mb} ميجابايت.',
  'device.health.w.low_disk_cache': 'مساحة القرص منخفضة: المتاح {mb} ميجابايت. تستخدم وسائط ScreenTinker {cache}.',
  'device.health.w.content_too_big': 'المحتوى المعيّن لهذه الشاشة ({content}) أكبر من المساحة المتاحة لها ({room}). سيستمر فشل التنزيل: استخدم ملفات أصغر أو عناصر أقل، أو خزّن الوسائط على ذاكرة USB أو بطاقة SD.',
  'device.info.media_cache': 'وسائط ScreenTinker: {size}',
  'device.info.media_assigned': 'المعيّن: {size}',
  'device.info.media_on_drive': 'على ذاكرة USB أو بطاقة SD',
  'device.info.media_on_drive_free': 'على ذاكرة USB أو بطاقة SD (المتاح {size})',
  'device.info.media_drive_missing': 'اختيرت ذاكرة USB أو بطاقة SD لكنها غير موجودة، ويُستخدم التخزين الداخلي',
  'presence.title': "مستشعر الوجود",
  'presence.tip': "مستشعر حركة (PIR) أو وجود (mmWave) موصول بأطراف Raspberry Pi. تدخل الشاشة وضع الاستعداد عندما لا يوجد أحد طوال هذه المدة، وتعود عندما يحضر شخص ما. لا يشغّل الشاشة أبدًا خارج جدولها.",
  'presence.pin': "الطرف",
  'presence.none': "بدون مستشعر",
  'presence.minutes': "الدقائق حتى الاستعداد",
  'presence.active_low': "الإشارة منخفضة عند وجود شخص",
  'presence.saved': "تم حفظ مستشعر الوجود",
  'presence.bad_minutes': "أدخل من 1 إلى 240 دقيقة",
  'presence.state.off': "لم تبدأ القراءة بعد",
  'presence.state.ok': "تتم قراءة المستشعر",
  'presence.state.busy': "يستخدم برنامج آخر هذا الطرف. تبقى الشاشة مضاءة.",
  'presence.state.no_access': "لا يُسمح للمشغّل بقراءة الأطراف (مستخدمه ليس في مجموعة gpio). تبقى الشاشة مضاءة.",
  'presence.state.error': "تعذرت قراءة المستشعر. تبقى الشاشة مضاءة.",
  'device.ctl.media_storage': 'تخزين الوسائط',

  // ---- trust ----
  'trust.feature.storage': 'تخزين الوسائط',

  // ---- device ----
  'device.ctl.media_storage_tip': 'المكان الذي تحفظ فيه هذه الشاشة الوسائط المنزّلة. عند التبديل يُفرَّغ المكان القديم ويُنزَّل المحتوى من جديد. بعض التلفازات لا تسمح للتطبيقات باستخدام ذاكرة USB.',
  'device.ctl.media_storage_internal': 'التخزين الداخلي',
  'device.ctl.media_storage_external': 'ذاكرة USB أو بطاقة SD',
  'device.toast.media_storage_set': 'تم تحديث مكان تخزين الوسائط، وستنزّل الشاشة محتواها من جديد.',
  'device.toast.media_storage_no_drive': 'تم الحفظ. لا توجد ذاكرة USB أو بطاقة SD موصولة بهذه الشاشة بعد، لذا تواصل استخدام التخزين الداخلي حتى توصيل واحدة.',
  'device.health.w.hot': 'حرارة مرتفعة: {c} °م.',
  'device.health.w.old_security_patch': 'تصحيح الأمان {patch} مضى عليه {months} من الأشهر. ربما توقفت الشركة المصنّعة عن تحديث هذا الجهاز.',
  'device.health.security_patch': 'تصحيح الأمان {v}',
  'device.health.badge': 'الصحة: المشكلات {n}',
  'device.health.packages': 'الحزم المعنية ({n})',
  'device.health.packages.security': 'الأمان:',
  'device.health.packages.other': 'أخرى:',
  'device.health.packages.more': '(يظهر أول {n})',
  'device.os_update.label': 'تحديثات نظام التشغيل',

  // ---- os_updates ----
  'os_updates.group_button': 'تحديثات نظام التشغيل',

  // ---- device ----
  'device.os_update.inherit': 'حسب المجموعة أو مساحة العمل (الافتراضي: إشعار فقط)',
  'device.os_update.notify': 'إشعار فقط',

  // ---- os_updates ----
  'os_updates.policy.notify': 'إشعار فقط',

  // ---- device ----
  'device.os_update.security': 'تحديثات الأمان تلقائيًا',
  'device.os_update.all': 'كل التحديثات تلقائيًا',
  'device.os_update.hint': 'تُثبَّت التحديثات التلقائية في هذا الوقت بتوقيت الجهاز (الفارغ = 03:00)، ولا يُعاد التشغيل إلا عند اللزوم. جرّب "كل التحديثات" على شاشة واحدة قبل تعميمها.',
  'device.os_update.effective.device': 'الآن: {policy} في {time}.',
  'device.os_update.effective.group': 'الآن: {policy} في {time}، من إعداد المجموعة.',
  'device.os_update.effective.default': 'الآن: {policy} (الافتراضي).',
  'device.os_update.effective.workspace': 'الآن: {policy} في {time}، من إعداد مساحة العمل.',
  'device.form.save_settings': 'حفظ الإعدادات',
  'device.color_mode.1bit_badge': 'أحادي 1-Bit',
  'device.color_mode.1bit_tip': 'أحادي اللون 1-Bit',
  'device.color_mode.gray4_badge': 'رمادي Gray4 (4 درجات)',
  'device.color_mode.gray4_tip': 'تدرج رمادي بـ 4 درجات',
  'device.color_mode.gray16_badge': 'رمادي Gray16 (16 درجة)',
  'device.color_mode.gray16_tip': 'تدرج رمادي بـ 16 درجة',
  'device.color_mode.spectra6_badge': 'ألوان Spectra 6',
  'device.color_mode.spectra6_tip': 'ألوان Spectra 6',
  'device.color_mode.24bit_badge': 'RGB بعمق 24-Bit',
  'device.color_mode.24bit_tip': 'RGB بعمق 24-Bit (ألوان حقيقية)',
  'device.color_mode.16bit_badge': 'RGB565 بعمق 16-Bit',
  'device.color_mode.16bit_tip': 'RGB565 بعمق 16-Bit (شاشة LCD عالية الألوان)',
  'device.form.color_mode_label': 'وضع الألوان',
  'device.form.color_mode_1bit': 'أحادي اللون 1-Bit (تحديث سريع، 48 KB)',
  'device.form.color_mode_gray4': 'تدرج رمادي بـ 4 درجات (تدرجات ناعمة، 96 KB)',
  'device.form.color_mode_hint': 'يستخدم التدرج الرمادي بـ 4 درجات دورة تحديث كاملة (نحو 1.8 ث) بدلًا من التحديث الجزئي السريع (350 مللي ثانية)، لإزالة آثار الصورة السابقة.',
  'device.form.refresh_mode_label': 'طريقة التحديث',
  'device.form.refresh_mode_smart_partial': 'جزئي ذكي (سريع مع تنظيف كامل دوري)',
  'device.form.refresh_mode_always_full': 'كامل دائمًا (بلا آثار، مع وميض عند التحديث)',
  'device.form.refresh_mode_hint': 'يستخدم الوضع الجزئي الذكي تحديثات بلا وميض مدتها 350 مللي ثانية، وينظّف الشاشة كل 6 تحديثات.',
  'device.form.dither_label': 'التنقيط (Dithering)',
  'device.form.dither_none': 'بلا (حد فاصل)',
  'device.form.dither_hint': 'اختر "بلا" للحصول على مساحات سوداء صلبة دون نقاط.',
  'device.readopt.button': 'استعادة من جهاز محذوف…',
  'device.readopt.button_hint': 'تطبيق إعدادات جهاز حُذف سابقًا على هذا الجهاز (لشاشة أُعيد إقرانها وتغيّرت بصمتها)',
  'device.readopt.title': 'استعادة الإعدادات من جهاز محذوف',
  'device.readopt.help': 'اختر جهازًا محذوفًا لنسخ إعداداته المحفوظة إلى "{name}". ستحل محل الإعدادات الحالية.',
  'device.readopt.empty': 'لا توجد أجهزة محذوفة في مساحة العمل هذه.',
  'device.readopt.unnamed': 'جهاز بلا اسم',
  'device.readopt.blocked': 'محظور',
  'device.readopt.summary_orientation': 'الاتجاه',

  // ---- templates ----
  'templates.filter_orientation': 'الاتجاه',

  // ---- config_copy ----
  'config_copy.field.orientation': 'الاتجاه',

  // ---- stock ----
  'stock.orientation_label': 'الاتجاه',

  // ---- device ----
  'device.readopt.summary_timezone': 'المنطقة الزمنية',

  // ---- widget ----
  'widget.field.timezone': 'المنطقة الزمنية',

  // ---- data_sources ----
  'data_sources.timezone_label': 'المنطقة الزمنية',

  // ---- grouprules ----
  'grouprules.field.timezone': 'المنطقة الزمنية',

  // ---- device ----
  'device.readopt.playlist_none': 'بلا',

  // ---- config_copy ----
  'config_copy.none': 'بلا',

  // ---- mixer ----
  'mixer.scene_no_source': 'بلا',

  // ---- device ----
  'device.readopt.playlist_removed': '(حُذفت قائمة التشغيل لاحقًا)',
  'device.readopt.last_seen': 'آخر ظهور',

  // ---- platform ----
  'platform.att.col_last_seen': 'آخر ظهور',

  // ---- device ----
  'device.readopt.removed': 'تاريخ الحذف',

  // ---- rooms ----
  'rooms.removed': 'تمت الإزالة',

  // ---- social ----
  'social.removed': 'تمت الإزالة',

  // ---- device ----
  'device.readopt.confirm': 'هل تريد تطبيق الإعدادات المحفوظة من "{source}" على "{target}"؟ ستحل محل الإعدادات الحالية.',
  'device.readopt.confirm_blocked': 'كان هذا الجهاز محظورًا، وتطبيق إعداداته سيحظر الجهاز الحالي أيضًا: سيُرفض اتصاله فورًا وتنطفئ الشاشة. هل تريد المتابعة؟',
  'device.readopt.success': 'تمت استعادة الإعدادات ({orientation})',
  'device.readopt.error': 'تعذّرت استعادة الإعدادات',
  'device.ctl.reboot_device': 'إعادة تشغيل الجهاز',
  'device.ctl.screen_off': 'إطفاء الشاشة',
  'device.ctl.screen_on': 'تشغيل الشاشة',
  'device.ctl.launch_player': 'فتح المشغّل',
  'device.ctl.reload_player': 'إعادة تحميل المشغّل',
  'device.ctl.reload_player_tip': 'إعادة تشغيل المشغّل على هذه الشاشة، فيجلب قائمة تشغيله المنشورة من جديد ويعيد عرضها.',
  'device.ctl.force_update': 'فرض التحديث',
  'device.ctl.clear_update_cache': 'مسح ملفات التحديث',
  'device.ctl.clear_update_cache_tip': 'حذف أي ملف تحديث نزّلته هذه الشاشة، لتجلب نسخة جديدة في الفحص التالي. استخدمه إذا تكرر فشل التحديثات.',
  'device.ctl.shutdown': 'إيقاف التشغيل',
  'device.ctl.set_server_url': 'تغيير عنوان الخادم',
  'device.ctl.set_server_url_tip': 'توجيه هذا الجهاز إلى عنوان خادم آخر. يتأكد أولًا من إمكانية الوصول إليه، ويبقى على العنوان الحالي إن تعذّر ذلك.',
  'device.ctl.set_server_url_prompt': 'عنوان الخادم الجديد لهذا الجهاز. يتأكد الجهاز من إمكانية الوصول إليه ولا ينتقل إلا إذا نجح ذلك:',
  'device.ctl.set_server_url_bad': 'أدخل عنوانًا كاملًا يبدأ بـ http:// أو https://.',

  // ---- moveserver ----
  'moveserver.url_bad': 'أدخل عنوانًا كاملًا يبدأ بـ http:// أو https://.',

  // ---- device ----
  'device.ctl.set_server_url_confirm': 'هل تريد توجيه هذا الجهاز إلى {url}؟ سيبقى على الخادم الحالي إذا تعذّر الوصول إلى الجديد.',
  'device.ctl.set_server_url_dispatched': 'تم الإرسال. سينتقل الجهاز إلى {url} بعد التأكد من إمكانية الوصول إليه.',
  'device.remote.start_prompt': 'انقر على "بدء التحكم" للبدء',
  'device.remote.start': 'بدء التحكم',
  'device.remote.stop': 'إنهاء التحكم',
  'device.talk.start': 'تحدث',

  // ---- mixer ----
  'mixer.guest_talk': 'تحدث',

  // ---- device ----
  'device.talk.two_way': 'صوت باتجاهين',
  'device.talk.stop': 'إنهاء الاتصال الداخلي',
  'device.talk.mute': 'كتم الميكروفون',
  'device.talk.unmute': 'تشغيل الميكروفون',
  'device.talk.no_mic': 'لا يوجد ميكروفون في تلك الشاشة، فالصوت في هذه الجلسة باتجاه واحد.',
  'device.talk.started': 'تم الاتصال الداخلي',
  'device.talk.failed': 'فشل الاتصال الداخلي',
  'device.talk.device_unreachable': 'الجهاز غير متصل، ولا يمكنه الانضمام إلى الاتصال الداخلي',
  'device.remote.vol_up': 'الصوت +',
  'device.remote.vol_down': 'الصوت -',
  'device.remote.home': 'الرئيسية',

  // ---- mixer ----
  'mixer.cam_home': 'الموضع الأساسي',

  // ---- device ----
  'device.remote.recents': 'التطبيقات الأخيرة',
  'device.remote.ok': 'OK',

  // ---- sso ----
  'sso.ldap_code_ok': 'OK',

  // ---- device ----
  'device.remote.settings': 'الإعدادات',

  // ---- settings ----
  'settings.title': 'الإعدادات',

  // ---- templates ----
  'templates.settings': 'الإعدادات',

  // ---- queue ----
  'queue.dash.settings': 'الإعدادات',

  // ---- curbside ----
  'curbside.dash.settings': 'الإعدادات',

  // ---- fresh ----
  'fresh.settings': 'الإعدادات',

  // ---- admin ----
  'admin.plugins.settings': 'الإعدادات',

  // ---- a11y ----
  'a11y.settings': 'الإعدادات',

  // ---- imp ----
  'imp.cat.settings': 'الإعدادات',

  // ---- device ----
  'device.remote.scrn_off': 'إطفاء',
  'device.remote.scrn_on': 'تشغيل',
  'device.remote.enable_system_view': 'تفعيل عرض النظام',
  'device.remote.system_view_tooltip': 'يطلب من مستخدم الجهاز السماح بالتقاط الشاشة كاملة، لتتمكن من رؤية الشاشة الرئيسية والإعدادات والتطبيقات الأخرى عن بُعد',
  'device.remote.capture_projection': 'تظهر الشاشة كاملة. يُمنح هذا الإذن لكل جلسة، ويُلغيه تحديث التطبيق فلا يظهر سوى المشغّل. تفعيل خدمة إمكانية الوصول يُبقيه بعد التحديثات.',
  'device.remote.capture_view': 'لا تُظهر هذه الشاشة سوى نافذة المشغّل، وأي شيء آخر على الجهاز يبدو فارغًا. اضغط على الزر أعلاه لاستعادة الشاشة كاملة، أو فعّل خدمة إمكانية الوصول من ScreenTinker على الجهاز لتبقى بعد التحديثات.',
  'device.remote.capture_none': 'التقاط الشاشة غير متاح على هذا الجهاز الآن.',
  'device.remote.system_view_hint': 'يتطلب موافقة لمرة واحدة على الجهاز',
  'device.remote.system_view_owner': 'عرض النظام مفعّل تلقائيًا (مالك الجهاز): الشاشة كاملة دون موافقة',
  'device.owner_tools.label': 'أدوات مالك الجهاز',
  'device.owner_tools.shell_ph': 'أمر (يعمل بمعرّف التطبيق)، مثل getprop ro.build.version.release',
  'device.owner_tools.apk_ph': 'https://…/app.apk',
  'device.owner_tools.install': 'إرسال APK',
  'device.owner_tools.hint': 'تعمل الأوامر بمعرّف التطبيق (وليس root). يُثبَّت ملف APK بصمت في وضع مالك الجهاز.',
  'device.owner_tools.apk_sent': 'أُرسل أمر تثبيت APK',
  'device.owner_tools.bad_url': 'أدخل رابط APK صالحًا (http أو https)',
  'device.remote.waiting_for_approval': 'بانتظار الموافقة على الجهاز...',
  'device.remote.system_view_enabled': 'عرض النظام مفعّل',
  'device.remote.unlocked_hint': 'أزرار التنقل والنظام متاحة الآن',
  'device.pl_item.widget_with_type': 'أداة ({type})',
  'device.pl_item.playlist_with_count_one': 'قائمة تشغيل · عنصر واحد',
  'device.pl_item.playlist_with_count_other': 'قائمة تشغيل · {n} عنصر',
  'device.pl_item.playlist_with_count_two': 'قائمة تشغيل · عنصران',
  'device.pl_item.playlist_with_count_few': 'قائمة تشغيل · {n} عناصر',
  'device.pl_item.playlist_with_count_many': 'قائمة تشغيل · {n} عنصرًا',
  'device.pl_item.youtube': 'YouTube',

  // ---- content ----
  'content.youtube': 'YouTube',
  'content.filter_type_youtube': 'YouTube',
  'content.type_youtube': 'YouTube',

  // ---- library ----
  'library.add.src_youtube': 'YouTube',

  // ---- smart ----
  'smart.type.youtube': 'YouTube',

  // ---- social ----
  'social.kind_youtube': 'YouTube',

  // ---- device ----
  'device.pl_item.video': 'فيديو',

  // ---- content ----
  'content.type_video': 'فيديو',

  // ---- slides ----
  'slides.slide.video': 'فيديو',
  'slides.kind.video': 'فيديو',

  // ---- designer ----
  'designer.el.video': 'فيديو',

  // ---- smart ----
  'smart.type.video': 'فيديو',

  // ---- device ----
  'device.pl_item.image': 'صورة',

  // ---- content ----
  'content.type_image': 'صورة',

  // ---- designer ----
  'designer.bg_image': 'صورة',
  'designer.el.image': 'صورة',

  // ---- smart ----
  'smart.type.image': 'صورة',

  // ---- device ----
  'device.pl_item.zone_label': 'المنطقة: {id}',
  'device.pl_item.no_zone': 'بلا منطقة',
  'device.pl_item.mute': 'كتم الصوت',

  // ---- mixer ----
  'mixer.audio_mute': 'كتم الصوت',

  // ---- device ----
  'device.pl_item.unmute': 'تشغيل الصوت',
  'device.copy.no_other_devices': 'لا توجد أجهزة أخرى للنسخ إليها',
  'device.copy.prompt': "إلى أي جهاز تريد نسخ قائمة التشغيل؟\n\n{list}\n\nأدخل الرقم:",
  'device.copy.invalid_selection': 'اختيار غير صالح',
  'device.assign.empty_all': 'لا يوجد محتوى أو أدوات أو صفحات كشك بعد. أنشئ شيئًا أولًا!',
  'device.assign.modal_title': 'إضافة إلى قائمة التشغيل',
  'device.assign.zone_label': 'المنطقة',

  // ---- layoutpl ----
  'layoutpl.zone_for_item': 'المنطقة',

  // ---- review ----
  'review.field.zone_id': 'المنطقة',

  // ---- corp ----
  'corp.hq.slot_zone': 'المنطقة',

  // ---- device ----
  'device.assign.zone_default': 'الافتراضية (ملء الشاشة)',
  'device.assign.zone_no_layout': 'لا يوجد تخطيط معيّن لهذا الجهاز، فسيُعرض المحتوى بملء الشاشة. لاستخدام المناطق، اختر تخطيطًا من قائمة التخطيط في هذا الجهاز.',
  'device.assign.zone_load_failed': 'تعذّر تحميل مناطق التخطيط. حدّث الصفحة وحاول من جديد.',
  'device.assign.zone_empty_layout': 'لا توجد مناطق في هذا التخطيط.',
  'device.assign.duration_label': 'مدة العرض (بالثواني، للصور والأدوات)',
  'device.assign.tab.media': 'الوسائط ({n})',
  'device.assign.tab.widgets': 'الأدوات ({n})',
  'device.assign.tab.kiosk': 'الكشك ({n})',
  'device.assign.no_media': 'لم تُرفع وسائط بعد',
  'device.assign.no_widgets': 'لم تُنشأ أدوات بعد.',
  'device.assign.no_kiosk': 'لا توجد صفحات كشك بعد.',

  // ---- playlist ----
  'playlist.no_kiosk_found': 'لا توجد صفحات كشك بعد.',

  // ---- device ----
  'device.assign.create_one': 'إنشاء واحدة',
  'device.assign.add_selected': 'إضافة المحدد',
  'device.assign.select_first': 'حدد عنصرًا أولًا',
  'device.assign.kiosk_widget_name': 'كشك: {name}',
  'device.toast.screenshot_requested': 'طُلبت لقطة الشاشة',
  'device.toast.screenshot_unsupported': 'لا يستطيع مشغّل هذه الشاشة التقاط لقطات',
  'device.toast.screenshot_offline': 'الشاشة غير متصلة، لذا لم تُطلب اللقطة',
  'device.toast.screenshot_failed': 'فشل طلب لقطة الشاشة، لم يستجب الخادم',
  'device.toast.renamed': 'تمت إعادة تسمية الشاشة',
  'device.toast.removing': 'جارٍ الإزالة...',
  'device.toast.removed': 'تمت إزالة الشاشة',
  'device.toast.settings_saved': 'تم حفظ الإعدادات',
  'device.toast.published': 'نُشرت قائمة التشغيل وتم تحديث الأجهزة',

  // ---- playlist ----
  'playlist.toast.published': 'نُشرت قائمة التشغيل وتم تحديث الأجهزة',

  // ---- device ----
  'device.toast.draft_discarded': 'تم تجاهل تغييرات المسودة',

  // ---- playlist ----
  'playlist.toast.draft_discarded': 'تم تجاهل تغييرات المسودة',

  // ---- device ----
  'device.toast.playlist_changed': 'تم تغيير قائمة التشغيل',
  'device.toast.layout_applied': 'تم تطبيق التخطيط',
  'device.toast.switched_to_fullscreen': 'تم التبديل إلى ملء الشاشة',
  'device.toast.added_to_playlist': 'تمت الإضافة إلى قائمة التشغيل',
  'device.toast.unmuted': 'تم تشغيل الصوت',
  'device.toast.muted': 'تم كتم الصوت',

  // ---- designer ----
  'designer.prop.muted': 'تم كتم الصوت',

  // ---- review ----
  'review.field.muted': 'تم كتم الصوت',

  // ---- mixer ----
  'mixer.audio_muted': 'تم كتم الصوت',

  // ---- device ----
  'device.pl_item.disabled': 'معطّل',

  // ---- schedule ----
  'schedule.lib.status_disabled': 'معطّل',

  // ---- trigger ----
  'trigger.disabled': 'معطّل',

  // ---- admin ----
  'admin.plugins.disabled': 'معطّل',

  // ---- device ----
  'device.pl_item.disabled_tip': 'غير منشور: تتخطى الشاشة هذا العنصر حتى يُفعَّل',
  'device.pl_item.enable': 'تفعيل',

  // ---- sso ----
  'sso.enable': 'تفعيل',

  // ---- admin ----
  'admin.plugins.enable': 'تفعيل',

  // ---- device ----
  'device.toast.item_enabled': 'تم التفعيل. انشر التغييرات ليظهر على الشاشة',
  'device.toast.zone_updated': 'تم تحديث المنطقة',

  // ---- zones ----
  'zones.override.saved': 'تم تحديث المنطقة',

  // ---- device ----
  'device.toast.removed_from_playlist': 'أُزيل المحتوى من قائمة التشغيل',
  'device.toast.removed_publish_to_update': 'أُزيل من قائمة التشغيل. تواصل الشاشة عرضه حتى تنشر التغييرات.',
  'device.toast.added_publish_to_update': 'أُضيف إلى قائمة التشغيل. يظهر على الشاشة بعد نشر التغييرات.',
  'device.toast.playlist_reordered': 'تم تغيير ترتيب قائمة التشغيل',

  // ---- playlist ----
  'playlist.toast.sorted': 'تم تغيير ترتيب قائمة التشغيل',

  // ---- device ----
  'device.toast.reboot_sent': 'أُرسل أمر إعادة التشغيل',
  'device.toast.shutdown_sent': 'أُرسل أمر إيقاف التشغيل',
  'device.toast.screen_off_sent': 'أُرسل أمر إطفاء الشاشة',
  'device.toast.screen_on_sent': 'أُرسل أمر تشغيل الشاشة',
  'device.toast.launch_sent': 'أُرسل أمر فتح المشغّل',
  'device.toast.reload_sent': 'أُرسل أمر إعادة التحميل. سيُعاد تشغيل المشغّل بعد لحظات.',
  'device.ctl.identify': 'تمييز',

  // ---- config_copy ----
  'config_copy.identify': 'تمييز',

  // ---- device ----
  'device.ctl.identify_tip': 'إظهار اسم هذه الشاشة ورمز QR لهذه الصفحة عليها لبضع ثوانٍ',
  'device.toast.identify_sent': 'أُرسل أمر التمييز. ستعرض الشاشة اسمها لمدة 10 ثوانٍ.',
  'device.toast.update_triggered': 'بدأ البحث عن تحديث',
  'device.toast.update_cache_cleared': 'تم مسح ملفات التحديث، وسيُنزَّل التحديث من جديد في الفحص التالي',
  'device.toast.remote_started': 'بدأت جلسة التحكم عن بُعد',
  'device.toast.remote_offline': 'الشاشة غير متصلة، لذا لم تبدأ جلسة التحكم',
  'device.toast.remote_unsupported': 'لا يدعم مشغّل هذه الشاشة التحكم عن بُعد',
  'device.toast.remote_forbidden': 'يمكنك مشاهدة هذه الشاشة دون التحكم بها.',
  'device.toast.command_queued': '{cmd}: الجهاز غير متصل، وسيصله الأمر عند عودة الاتصال',
  'device.toast.command_undeliverable': '{cmd}: الجهاز غير متصل ولا يمكن حفظ الأمر لإرساله لاحقًا',
  'device.toast.command_no_ack': '{cmd}: لم يستجب الخادم',
  'device.toast.command_refused': '{cmd}: رفضه الخادم ({reason})',
  'device.toast.command_unsupported': '{cmd}: لا يدعمه هذا المشغّل ({cap}). أعد تحميل الصفحة لتحديث الأوامر.',
  'device.caps.title': 'إمكانات المشغّل',
  'device.caps.declared': 'كما أبلغ عنها المشغّل نفسه. تُخفى الأوامر التي لا تدعمها هذه الشاشة.',
  'device.caps.assumed': 'لم يُبلغ هذا المشغّل عن إمكاناته، لذا تُستخدم القيم الافتراضية لمنصته. تتحدث عند اتصاله التالي.',
  'device.caps.none': 'يُبلغ المشغّل أنه لا يدعم أي أوامر.',
  'device.clock.label': 'ساعة الجهاز',
  'device.clock.reported': '{time} كما أُبلغ عنها',
  'device.clock.override_note': 'تعمل الجداول وفق هذه المنطقة · يُبلغ الجهاز عن {zone}',
  'device.clock.skew': '⚠ فارق الساعة {amount}، وقد تعمل الجداول في وقت محلي خاطئ',
  'device.trigcfg.title': 'المشغّلات الشرطية: إعدادات الاستقبال',
  'device.trigcfg.intro': 'يسمح لنظام تحكم على هذه الشبكة المحلية بمقاطعة قائمة التشغيل. الطريقتان متوقفتان حتى تفعّلهما، ولا يعمل شيء دون مفتاح سري.',
  'device.trigcfg.accept_http': 'استقبال HTTP',
  'device.trigcfg.accept_udp': 'استقبال UDP',
  'device.trigcfg.group_ph': 'مجموعة البث المتعدد (239.x.x.x)',
  'device.trigcfg.clear_all_ph': 'رمز مسح الكل',
  'device.trigcfg.save': 'حفظ إعدادات المشغّلات',
  'device.trigcfg.secret': 'المفتاح السري المشترك',
  'device.trigcfg.secret_unset': 'غير محدد، فلا يمكن للمشغّلات أن تعمل',
  'device.trigcfg.secret_note': 'يكتبه مسؤول التكامل في نظام التحكم. كل من يعرفه على هذه الشبكة يستطيع تغيير ما تعرضه الشاشة.',
  'device.trigcfg.generate': 'توليد',

  // ---- members ----
  'members.modal.generate': 'توليد',

  // ---- device ----
  'device.trigcfg.rotate_confirm': 'هل تريد تغيير المفتاح السري المشترك؟ ستتوقف أنظمة التحكم التي تستخدم المفتاح القديم حتى تُحدَّث.',
  'device.trigcfg.saved_live': 'تم الحفظ ووصل إلى الشاشة',
  'device.trigcfg.saved_queued': 'تم الحفظ. الشاشة غير متصلة، وستحصل عليه عند عودة اتصالها',
  'device.trig.title': 'المشغّلات الشرطية',

  // ---- config_copy ----
  'config_copy.field.rows.triggers': 'المشغّلات الشرطية',

  // ---- device ----
  'device.trig.none_seen': 'لم يصل شيء إلى هذه الشاشة بعد: إما لم يُرسَل شيء، أو أنه لا يصل إلى هنا.',
  'device.trig.arriving_refused': 'الرسائل تصل إلى هذه الشاشة لكنها تُرفض. راجع الرمز والمفتاح السري، لا الشبكة.',
  'device.trig.working': 'تصل المشغّلات وتُقبل.',
  'device.trig.self_ok': 'الاختبار الذاتي: تستقبل من مجموعتها',
  'device.trig.self_fail': 'الاختبار الذاتي: لا تستقبل من مجموعتها',
  'device.trig.rejoins': 'مرات إعادة الانضمام: {n}',
  'device.trig.counts': 'الواردة {received} · المقبولة {accepted} · المرفوضة {rejected}',
  'device.trig.last_seen': 'آخر رسالة {when}',
  'device.trig.definitions': 'المشغّلات على هذه الشاشة: {n}',
  'device.trig.showing': 'تعرض "{name}" (عبر {source})',
  'device.trig.join_error': 'تعذّر الانضمام إلى المجموعة: {err}',
  'device.event.web_error': 'تعطّلت صفحة الويب',
  'device.event.load_error': 'لم تُحمَّل صفحة الويب',
  'device.event.http_error': 'أعادت صفحة الويب خطأً',
  'device.event.renderer_gone': 'انهارت صفحة الويب',
  'device.event.webview_too_old': 'تحتاج صفحة الويب إلى إصدار أحدث من WebView',
  'device.caps.web_interactive': 'صفحات الويب التفاعلية:',
  'device.caps.web_interactive_full': 'كاملة (يفتح الموقع في متصفح خاص به، وتُحظر الروابط خارج المواقع المسموح بها، ويُمسح كل شيء بعد كل زائر)',
  'device.caps.web_interactive_framed': 'محدودة (يعمل الموقع داخل إطار: المواقع التي ترفض ذلك تبقى فارغة، ولا تستطيع الشاشة حظر المواقع الأخرى أو مسح ما يتركه الزائر، فقد يبقى تسجيل الدخول بعد إعادة الضبط)',
  'device.caps.web_interactive_none': 'غير مدعومة (تظهر الصفحات التفاعلية كصفحات ويب عادية)',
  'device.caps.web_no_h264': 'لا يستطيع محرك الويب في هذا المشغّل عرض فيديو H.264 (مثل بث YouTube المباشر). راجع #1281.',
  'device.caps.web_no_h264_link': 'حلول بديلة',
  'device.form.location_label': 'الموقع',

  // ---- library ----
  'library.breadcrumb': 'الموقع',

  // ---- widget ----
  'widget.field.location': 'الموقع',
  'widget.field.location_source': 'الموقع',

  // ---- designer ----
  'designer.prop.location': 'الموقع',

  // ---- data_sources ----
  'data_sources.weather_location_label': 'الموقع',

  // ---- config_copy ----
  'config_copy.field.location_label': 'الموقع',

  // ---- exp ----
  'exp.r.location': 'الموقع',

  // ---- pos ----
  'pos.location': 'الموقع',

  // ---- device ----
  'device.form.location_placeholder': 'ابحث عن مدينة أو عنوان',
  'device.form.location_hint': 'يُستخدم لشروط الطقس والمنطقة في قوائم التشغيل.',
  'device.form.location_weather': 'الطقس هنا الآن: {cond}، {temp} °م',
  'device.form.tags_label': 'الوسوم',

  // ---- content ----
  'content.label_tags': 'الوسوم',

  // ---- library ----
  'library.inspector.tags': 'الوسوم',

  // ---- config_copy ----
  'config_copy.field.tags': 'الوسوم',

  // ---- menu ----
  'menu.item_tags': 'الوسوم',

  // ---- device ----
  'device.form.tags_placeholder': 'lobby, portrait, floor-2',
  'device.form.tags_hint': 'افصل بينها بفواصل. تختار المجموعات ذات القواعد شاشاتها بحسب الوسوم.',
  'device.toast.joined_group': 'أصبحت في المجموعة "{name}"',
  'device.toast.left_group': 'لم تعد في المجموعة "{name}"',
  'device.enrol.create': 'إنشاء رابط لمشغّل الويب',
  'device.enrol.create_hint': 'يعطي هذه الشاشة رابطًا يمكنك فتحه في أي متصفح لعرضها هناك. يواصل المشغّل الحالي عمله دون تغيير. وعند فتح الرابط في مكان ثانٍ والشاشة تعمل، تُضاف نسخة مطابقة تعرض الشيء نفسه.',
  'device.enrol.none': 'لا يوجد رابط لمشغّل الويب لهذه الشاشة بعد. يمكن لأحد المحررين إنشاؤه.',
  'device.creds_hidden': 'لا يرى هذا سوى المحررين.',
  'device.mirror.banner_prefix': 'هذه الشاشة نسخة مطابقة لـ',
  'device.mirror.banner_body': 'تعرض دائمًا ما تعرضه تلك الشاشة: غيّر المحتوى والتخطيط والجداول هناك. أما الحالة ولقطات الشاشة وإثبات العرض هنا فتخص هذه الشاشة.',
  'device.mirror.location': 'تُعرض في {location}',
  'device.mirrors.none': 'افتح هذا الرابط في مكان آخر والشاشة تعمل، وسيظهر هنا كنسخة مطابقة تعرض المحتوى نفسه ولها حالتها وعرضها عن بُعد.',
  'device.mirrors.title': 'تُعرض أيضًا في ({n})',
  'device.mirrors.hint': 'كل مكان يُفتح فيه رابط هذه الشاشة نسخة مطابقة: تعرض محتواها وتُحسب شاشة. أزل واحدة لفصلها، ولن تعود إلا إذا فُتح الرابط هناك من جديد.',
  'device.mirrors.last_seen': 'آخر ظهور {when}',
  'device.mirrors.never': 'أبدًا',

  // ---- templates ----
  'templates.never': 'أبدًا',

  // ---- alerts ----
  'alerts.never': 'أبدًا',

  // ---- capf ----
  'capf.never': 'أبدًا',

  // ---- fresh ----
  'fresh.never': 'أبدًا',

  // ---- scim ----
  'scim.never': 'أبدًا',

  // ---- platform ----
  'platform.att.never': 'أبدًا',

  // ---- servers ----
  'servers.never': 'أبدًا',

  // ---- cloud_app ----
  'cloud_app.never': 'أبدًا',

  // ---- exp ----
  'exp.never': 'أبدًا',

  // ---- noc ----
  'noc.never': 'أبدًا',

  // ---- sitecache ----
  'sitecache.never': 'أبدًا',

  // ---- device ----
  'device.mirrors.confirm_remove': 'هل تريد إزالة {name}؟ ستتوقف تلك الشاشة عن عرض هذه الشاشة حتى يفتح أحد الرابط هناك من جديد.',
  'device.mirrors.removed': 'تمت إزالة النسخة المطابقة',
  'device.mirror.now_playing': 'نسخة مطابقة لـ {source}: تعرض {playlist}',
  'device.mirror.now_playing_item': 'نسخة مطابقة لـ {source}: تعرض {playlist} (الآن: {item})',
  'device.mirror.now_nothing': 'نسخة مطابقة لـ {source}: لا يوجد شيء معيّن لها بعد',
  'device.block.block': 'حظر',
  'device.block.unblock': 'إلغاء الحظر',
  'device.block.blocked': 'تم حظر الجهاز، وسيُرفض عند محاولة اتصاله التالية',
  'device.block.unblocked': 'تم إلغاء حظر الجهاز',
  'device.current_screen_alt': 'الشاشة الحالية',
  'device.pip.title': 'اختبار النافذة العائمة (PiP)',
  'device.pip.type_image': 'صورة',

  // ---- ai_settings ----
  'ai_settings.kind.image': 'صورة',

  // ---- device ----
  'device.pip.type_web': 'ويب',
  'device.pip.uri_ph': 'https://… (رابط صورة أو صفحة)',
  'device.pip.pos_top_right': 'أعلى اليمين',
  'device.pip.pos_top_left': 'أعلى اليسار',
  'device.pip.pos_bottom_right': 'أسفل اليمين',
  'device.pip.pos_bottom_left': 'أسفل اليسار',
  'device.pip.pos_center': 'الوسط',
  'device.pip.duration_tip': 'بالثواني (0 = حتى تُزال)',
  'device.pip.send': 'إرسال النافذة',
  'device.pip.clear': 'إزالة النافذة',
  'device.pip.uri_required': 'أدخل رابط النافذة',
  'device.pip.sent': 'أُرسلت النافذة (وصلت {sent}، غير متصلة {offline})',
  'device.pip.cleared': 'تمت إزالة النافذة',
  'device.diag.title': 'تشخيص معدل الإطارات',
  'device.diag.waiting': 'بانتظار الشاشة…',
  'device.diag.refresh': 'تحديث',

  // ---- wall ----
  'wall.live_refresh': 'تحديث',

  // ---- storage ----
  'storage.refresh': 'تحديث',

  // ---- os_updates ----
  'os_updates.refresh': 'تحديث',

  // ---- admin ----
  'admin.diag.refresh': 'تحديث',

  // ---- noc ----
  'noc.refresh': 'تحديث',

  // ---- device ----
  'device.diag.long_frames': 'الإطارات البطيئة',
  'device.diag.worst_stall': 'أطول توقف',
  'device.diag.meta_intro': 'تُبلغ الشاشة التي تشغّل هذه الأداة عن توقيت إطاراتها هنا كل بضع ثوانٍ.',
  'device.diag.no_report': 'لا يوجد تقرير بعد',
  'device.diag.no_data': 'لم تصل بيانات بعد. تأكد من أن الشاشة تعرض هذه الأداة، ثم انتظر بضع ثوانٍ.',
  'device.diag.no_live_report': 'لا يوجد تقرير حي',
  'device.diag.measuring': 'جارٍ القياس',
  'device.diag.viewport': 'مساحة العرض {vp}',
  'device.diag.running': 'تعمل منذ {s} ث',
  'device.diag.last_report': 'آخر تقرير قبل {s} ث',
  'device.diag.recent_stalls': 'التوقفات الأخيرة: {list}',
  'device.seconds_ago': 'قبل {n} ث',

  // ---- servers ----
  'servers.ago_s': 'قبل {n} ث',

  // ---- sitecache ----
  'sitecache.ago_s': 'قبل {n} ث',

  // ---- device ----
  'device.wall_panel.notice': 'جزء من جدار الفيديو {name}، وتعرض محتوى الجدار.',
  'device.wall_panel.open': 'فتح الجدار',
  'device.wall_panel.locked': 'هذه الشاشة جزء من جدار فيديو، لذا تعرض محتواه. حدد قائمة التشغيل والتخطيط من صفحة الجدار.',
  'device.event.playback_error': 'خطأ في العرض',
  'device.event.no_picture': 'عُرض فيديو بلا صورة (لا تستطيع هذه الشاشة فك ترميزه)',

  // ---- playlist ----
  'playlist.folders_empty_hidden': 'المجلدات الفارغة المخفية: {n}',
  'playlist.folder_label': 'تصفية حسب المجلد',
  'playlist.folder_all': 'كل المجلدات',
  'playlist.reorder_stale_reloaded': 'تغيّرت قائمة التشغيل منذ فتحتها، فأُعيد تحميلها. انقل العنصر من جديد.',
  'playlist.folder_root': 'بلا مجلد',

  // ---- schedule ----
  'schedule.pick_no_folder': 'بلا مجلد',

  // ---- playlist ----
  'playlist.more_matches': '{n} نتيجة أخرى مطابقة. ضيّق البحث أو اختر مجلدًا',
  'playlist.library_truncated': 'هذه المكتبة كبيرة جدًا، فلا يظهر هنا كل ما فيها. استخدم البحث أو اختر مجلدًا للعثور على العنصر.',
  'playlist.add_hold': 'إضافة فاصل ثابت',
  'playlist.hold.title': 'إضافة فاصل ثابت',
  'playlist.hold.mode': 'ما تعرضه الشاشة',
  'playlist.hold.freeze_desc': 'يبقى آخر إطار من العنصر السابق على الشاشة.',
  'playlist.hold.blank_desc': 'تصبح الشاشة سوداء.',
  'playlist.hold.seconds': 'المدة (بالثواني)',
  'playlist.hold.err_seconds': 'أدخل عدد ثوانٍ من 1 إلى 86400.',
  'playlist.hold.players': 'الشاشات التي لا يدعم مشغّلها الفاصل تتخطى هذه الخطوة.',
  'playlist.hold.add': 'إضافة إلى قائمة التشغيل',

  // ---- library ----
  'library.bulk.add_playlist': 'إضافة إلى قائمة التشغيل',
  'library.playlist.ok': 'إضافة إلى قائمة التشغيل',

  // ---- templates ----
  'templates.add_to_playlist': 'إضافة إلى قائمة التشغيل',

  // ---- playlist ----
  'playlist.title': 'قوائم التشغيل',
  'playlist.tab_playlists': 'قوائم التشغيل',

  // ---- member_groups ----
  'member_groups.scope.playlists': 'قوائم التشغيل',

  // ---- creq ----
  'creq.form.target_playlists': 'قوائم التشغيل',

  // ---- corp ----
  'corp.tab.playlists': 'قوائم التشغيل',

  // ---- imp ----
  'imp.cat.playlists': 'قوائم التشغيل',

  // ---- playlist ----
  'playlist.subtitle': 'أنشئ قوائم تشغيل المحتوى وأدرها',
  'playlist.show_auto_generated': 'إظهار القوائم التلقائية',
  'playlist.new_playlist_btn': '+ قائمة تشغيل جديدة',
  'playlist.new_playlist': 'قائمة تشغيل جديدة',
  'playlist.empty_title': 'لا توجد قوائم تشغيل بعد',

  // ---- templates ----
  'templates.no_playlists': 'لا توجد قوائم تشغيل بعد',

  // ---- playlist ----
  'playlist.empty_desc': 'أنشئ قائمة تشغيلك الأولى لترتيب محتوى شاشاتك.',
  'playlist.all_auto_generated': 'كل قوائم التشغيل تلقائية. فعّل "إظهار القوائم التلقائية" لرؤيتها.',
  'playlist.tag_auto': 'تلقائية',
  'playlist.tag_draft': 'مسودة',
  'playlist.item_count_one': 'عنصر واحد',
  'playlist.item_count_other': '{n} عنصر',
  'playlist.item_count_two': 'عنصران',
  'playlist.item_count_few': '{n} عناصر',
  'playlist.item_count_many': '{n} عنصرًا',
  'playlist.created_at': 'أُنشئت في {date}',
  'playlist.display_count_one': 'شاشة واحدة',
  'playlist.display_count_other': '{n} شاشة',
  'playlist.display_count_two': 'شاشتان',
  'playlist.display_count_few': '{n} شاشات',
  'playlist.assigned_to_one': 'معيّنة لشاشة واحدة',
  'playlist.assigned_to_other': 'معيّنة لـ {n} شاشة',
  'playlist.assigned_to_two': 'معيّنة لشاشتين',
  'playlist.assigned_to_few': 'معيّنة لـ {n} شاشات',
  'playlist.load_failed': 'تعذّر تحميل قوائم التشغيل: {error}',
  'playlist.back_to_playlists': 'العودة إلى قوائم التشغيل',
  'playlist.name_placeholder': 'اسم قائمة التشغيل',
  'playlist.desc_placeholder': 'الوصف (اختياري)',

  // ---- member_groups ----
  'member_groups.description': 'الوصف (اختياري)',

  // ---- menu ----
  'menu.item_description': 'الوصف (اختياري)',

  // ---- playlist ----
  'playlist.create_btn': 'إنشاء',

  // ---- admin ----
  'admin.create_org.submit': 'إنشاء',

  // ---- corp ----
  'corp.form.create': 'إنشاء',

  // ---- playlist ----
  'playlist.add_desc_placeholder': 'أضف وصفًا...',
  'playlist.click_to_rename': 'انقر لإعادة التسمية',
  'playlist.click_to_edit_desc': 'انقر لتعديل الوصف',
  'playlist.add_content': '+ إضافة محتوى',
  'playlist.delete_playlist': 'حذف قائمة التشغيل',
  'playlist.admin_lock.badge': 'للمسؤولين فقط',
  'playlist.admin_lock.tip': 'لا يعدّل هذه القائمة أو يرتّبها أو يحذفها سوى مسؤولي مساحة العمل.',
  'playlist.admin_lock.note': 'هذه القائمة للمسؤولين فقط، فيمكنك الاطلاع عليها دون تغييرها. اطلب التعديل من مسؤول مساحة العمل.',
  'playlist.admin_lock.lock': 'قصرها على المسؤولين',
  'playlist.admin_lock.unlock': 'فتحها للمحررين',
  'playlist.admin_lock.toast_locked': 'تم قفل القائمة، ولا يعدّلها الآن سوى مسؤولي مساحة العمل.',
  'playlist.admin_lock.toast_unlocked': 'تم فتح القائمة، ويمكن للمحررين تعديلها من جديد.',
  'playlist.layout_fullscreen': 'ملء الشاشة: يتشارك كل المحتوى الشاشة كاملة',
  'playlist.zones_count_one': 'منطقة واحدة',
  'playlist.zones_count_other': '{n} منطقة',
  'playlist.zones_count_two': 'منطقتان',
  'playlist.zones_count_few': '{n} مناطق',
  'playlist.layout_ambiguous': 'تشير العناصر إلى مناطق من أكثر من تخطيط',
  'playlist.preview_prev': 'السابق',

  // ---- schedule ----
  'schedule.prev': 'السابق',

  // ---- servers ----
  'servers.prev': 'السابق',

  // ---- orgov ----
  'orgov.prev': 'السابق',

  // ---- playlist ----
  'playlist.preview_position': '{current} من {total}',
  'playlist.preview_zoned': 'تُعرض المناطق معًا',
  'playlist.items_empty': 'قائمة التشغيل هذه فارغة',
  'playlist.items_empty_hint': 'انقر على "إضافة محتوى" لإضافة عناصر.',
  'playlist.duration': 'المدة',
  'playlist.bulk.duration': 'المدة',

  // ---- library ----
  'library.col.duration': 'المدة',

  // ---- review ----
  'review.field.duration_sec': 'المدة',

  // ---- playlist ----
  'playlist.dwell': 'مدة البقاء',

  // ---- slides ----
  'slides.slide.dwell': 'مدة البقاء',

  // ---- playlist ----
  'playlist.play_to_end': 'العرض حتى النهاية',
  'playlist.play_to_end_hint': 'الانتقال عند انتهاء الفيديو. تلتزم المجموعات المتزامنة وجدران الفيديو بالمدة الثابتة لتبقى الشاشات متزامنة.',
  'playlist.play_to_end_fallback': 'المدة البديلة',

  // ---- corp ----
  'corp.preview.tag_fallback': 'احتياطي',

  // ---- playlist ----
  'playlist.play_to_end_fallback_hint': 'تُستخدم فقط إذا تعذّر على الشاشة معرفة طول الفيديو.',
  'playlist.dwell_hint': 'مدة البقاء على هذه القناة المباشرة بالثواني. ‏0 = البقاء حتى يُتخطى العنصر (بجدول، أو تعطيل، أو شرط).',
  'playlist.weight': 'الوزن',
  'playlist.bulk.weight': 'الوزن',
  'playlist.sec': 'ث',
  'playlist.play_from': 'من',

  // ---- itemsched ----
  'itemsched.from': 'من',

  // ---- cloud_folders ----
  'cloud_folders.from': 'من',

  // ---- bi ----
  'bi.w_from': 'من',

  // ---- playlist ----
  'playlist.play_until': 'إلى',

  // ---- itemsched ----
  'itemsched.to': 'إلى',

  // ---- bi ----
  'bi.w_to': 'إلى',

  // ---- playlist ----
  'playlist.play_window_hint': 'اختياري. تتخطى الشاشة هذا العنصر خارج هذه الفترة، وفق التوقيت المحلي للشاشة. الفارغ يعني العرض دائمًا. انشر التغييرات لتصل إلى الأجهزة.',
  'playlist.select_all': 'تحديد الكل',

  // ---- content ----
  'content.batch_select_all': 'تحديد الكل',

  // ---- platform ----
  'platform.cleanup.select_all': 'تحديد الكل',

  // ---- playlist ----
  'playlist.selected': 'المحدد: {n}',

  // ---- widget ----
  'widget.picker.selected_count': 'المحدد: {n}',

  // ---- templates ----
  'templates.bulk_selected': 'المحدد: {n}',

  // ---- servers ----
  'servers.connect.ws_selected': 'المحدد: {n}',

  // ---- playlist ----
  'playlist.bulk.cut': 'قص',

  // ---- slides ----
  'slides.edit.cut': 'قص',

  // ---- mixer ----
  'mixer.tx.cut': 'قطع',

  // ---- playlist ----
  'playlist.bulk.paste': 'لصق',

  // ---- slides ----
  'slides.edit.paste': 'لصق',

  // ---- playlist ----
  'playlist.bulk.delete': 'حذف',

  // ---- content ----
  'content.btn_delete': 'حذف',

  // ---- library ----
  'library.bulk.delete': 'حذف',

  // ---- schedule ----
  'schedule.ctx_delete': 'حذف',
  'schedule.peek_delete': 'حذف',

  // ---- slides ----
  'slides.edit.delete': 'حذف',

  // ---- admin ----
  'admin.promo.delete': 'حذف',
  'admin.orgs.delete_ws': 'حذف',

  // ---- translate ----
  'translate.delete': 'حذف',

  // ---- playlist ----
  'playlist.bulk.duplicate': 'تكرار',

  // ---- schedule ----
  'schedule.ctx_duplicate': 'تكرار',

  // ---- widget ----
  'widget.duplicate': 'تكرار',

  // ---- slides ----
  'slides.edit.duplicate': 'تكرار',

  // ---- playlist ----
  'playlist.bulk.window': 'من / إلى',
  'playlist.bulk.validity': 'الأيام والساعات',
  'playlist.bulk.activate': 'تفعيل',
  'playlist.bulk.deactivate': 'تعطيل',
  'playlist.bulk.log_on': 'تسجيل مرات العرض',
  'playlist.bulk.log_off': 'عدم التسجيل',
  'playlist.bulk.fit': 'الملاءمة',
  'playlist.bulk.fit_contain': 'الملاءمة',

  // ---- layout ----
  'layout.prop.fit': 'الملاءمة',

  // ---- bi ----
  'bi.w_fit': 'الملاءمة',

  // ---- playlist ----
  'playlist.bulk.fit_placeholder': 'ضبط الملاءمة…',
  'playlist.fit_badge_tip': 'ملاءمة خاصة بهذا العنصر',
  'playlist.bulk.fit_inherit': 'حسب التخطيط',

  // ---- layoutpl ----
  'layoutpl.label': 'التخطيط',

  // ---- zones ----
  'zones.override.group_layout': 'التخطيط',

  // ---- widget ----
  'widget.field.layout': 'التخطيط',

  // ---- review ----
  'review.type.layout': 'التخطيط',

  // ---- config_copy ----
  'config_copy.field.layout_id': 'التخطيط',

  // ---- rooms ----
  'rooms.layout': 'التخطيط',

  // ---- social ----
  'social.w_layout': 'التخطيط',

  // ---- corp ----
  'corp.where.col_layout': 'التخطيط',

  // ---- playlist ----
  'playlist.bulk.fit_cover': 'ملء',
  'playlist.bulk.fit_fill': 'تمديد',

  // ---- bi ----
  'bi.fit_fill': 'تمديد',

  // ---- playlist ----
  'playlist.bulk.transition': 'الانتقال',

  // ---- widget ----
  'widget.type.transition.name': 'الانتقال',

  // ---- mixer ----
  'mixer.transition': 'الانتقال',

  // ---- playlist ----
  'playlist.bulk.condition': 'إذا كانت البيانات…',
  'playlist.bulk.copied': 'العناصر المنسوخة: {n}',
  'playlist.bulk.cut_done': 'العناصر المقصوصة: {n}',
  'playlist.bulk.pasted': 'العناصر الملصقة: {n}',
  'playlist.bulk.deleted': 'العناصر المحذوفة: {n}',
  'playlist.bulk.updated': 'العناصر المحدّثة: {n}',
  'playlist.bulk.no_transition': 'لا توجد أدوات انتقال في مساحة العمل هذه',
  'playlist.bulk.clip_failed': 'تعذّر النسخ إلى الحافظة، لذا لم يُقص شيء',
  'playlist.bulk.deactivate_all_warn': 'سيؤدي هذا إلى تعطيل كل العناصر، فلن تعرض الشاشات التي تستخدم هذه القائمة شيئًا حتى تعيد التفعيل أو تضيف محتوى. هل تريد المتابعة؟',
  'playlist.condition.slug': 'معرّف مصدر البيانات',
  'playlist.condition.path': 'مسار الحقل',
  'playlist.condition.op': 'المقارنة',

  // ---- history ----
  'history.compare': 'المقارنة',

  // ---- playlist ----
  'playlist.condition.value': 'القيمة',

  // ---- signs ----
  'signs.row_value': 'القيمة',
  'signs.tpl.reception.row_value': 'القيمة',

  // ---- playlist ----
  'playlist.condition.clear': 'مسح الشرط',
  'playlist.condition.hint': 'تتخطى الشاشة هذا العنصر ما لم يتحقق الشرط. تستخدم حقول مصادر البيانات آخر قيم تم جلبها، وتأتي الوسوم والبيانات الوصفية من المحتوى. إذا غابت قيمة مصدر البيانات فسيُعرض العنصر. انشر التغييرات لتصل إلى الأجهزة.',
  'playlist.condition.no_sources': 'لا توجد مصادر بيانات في مساحة العمل هذه بعد. أضف واحدًا من صفحة مصادر البيانات أولًا.',
  'playlist.condition.type': 'عندما',

  // ---- schedule ----
  'schedule.lib.filter_when': 'الوقت',
  'schedule.lib.col_when': 'الوقت',

  // ---- signs ----
  'signs.tpl.event.f.eyebrow': 'الموعد',

  // ---- auto ----
  'auto.col.when': 'عندما',

  // ---- playlist ----
  'playlist.condition.type_ds': 'حقل من مصدر بيانات',
  'playlist.condition.type_tag': 'يحمل وسمًا أو لا يحمله',
  'playlist.condition.type_meta': 'حقل من البيانات الوصفية',
  'playlist.condition.tag': 'الوسم',

  // ---- library ----
  'library.bulk.tag': 'الوسم',

  // ---- templates ----
  'templates.filter_tag': 'الوسم',

  // ---- smart ----
  'smart.field.tag': 'الوسم',

  // ---- grouprules ----
  'grouprules.field.tag': 'الوسم',

  // ---- playlist ----
  'playlist.condition.tag_has': 'يحمل الوسم',
  'playlist.condition.tag_lacks': 'لا يحمل الوسم',
  'playlist.move_up': 'نقل لأعلى',

  // ---- widget ----
  'widget.dir.move_up': 'نقل لأعلى',

  // ---- menu ----
  'menu.move_up': 'نقل لأعلى',

  // ---- playlist ----
  'playlist.move_down': 'نقل لأسفل',

  // ---- widget ----
  'widget.dir.move_down': 'نقل لأسفل',

  // ---- menu ----
  'menu.move_down': 'نقل لأسفل',

  // ---- playlist ----
  'playlist.remove_item': 'إزالة العنصر',
  'playlist.item_widget': 'أداة',

  // ---- layout ----
  'layout.type_widget': 'أداة',

  // ---- review ----
  'review.type.widget': 'أداة',

  // ---- a11y ----
  'a11y.type.widget': 'أداة',

  // ---- exp ----
  'exp.kind.widget': 'أداة',

  // ---- playlist ----
  'playlist.unknown_type': 'نوع غير معروف',
  'playlist.delete_on_screens': "وهي على {n} من الشاشات التي ستتوقف عن تشغيلها:",
  'playlist.confirm_delete': 'هل تريد حذف "{name}"؟ لا يمكن التراجع عن هذا.',

  // ---- widget ----
  'widget.confirm_delete': 'هل تريد حذف "{name}"؟ لا يمكن التراجع عن هذا.',

  // ---- playlist ----
  'playlist.draft.discard_changes': 'تجاهل التغييرات',
  'playlist.toast.created': 'تم إنشاء قائمة التشغيل',
  'playlist.toast.deleted': 'تم حذف قائمة التشغيل',
  'playlist.toast.item_removed': 'تمت إزالة العنصر',
  'playlist.add_modal_title': 'إضافة محتوى إلى قائمة التشغيل',
  'playlist.tab_content': 'المحتوى',

  // ---- schedule ----
  'schedule.content_label': 'المحتوى',

  // ---- layout ----
  'layout.type_content': 'المحتوى',

  // ---- wall ----
  'wall.content': 'المحتوى',

  // ---- slides ----
  'slides.tab_content': 'المحتوى',

  // ---- report ----
  'report.col.content': 'المحتوى',

  // ---- review ----
  'review.type.content': 'المحتوى',

  // ---- platform ----
  'platform.cleanup.col_content': 'المحتوى',

  // ---- audience ----
  'audience.col_item': 'المحتوى',

  // ---- forecast ----
  'forecast.items': 'المحتوى',

  // ---- playlist ----
  'playlist.tab_kiosk': 'الكشك',
  'playlist.folders_matching': 'المجلدات المطابقة:',
  'playlist.item_kiosk': 'صفحة كشك',
  'playlist.generated_from_slides': 'تُنشأ هذه القائمة تلقائيًا من الشرائح. عدّل عرض الشرائح نفسه حتى لا تضيع تغييراتك عند نشره من جديد.',
  'playlist.go_to_slides': 'الانتقال إلى الشرائح',
  'playlist.go_to_playlist': 'الانتقال إلى قائمة التشغيل',
  'playlist.go_to_image': 'الانتقال إلى الصورة',
  'playlist.go_to_widget': 'الانتقال إلى الأداة',
  'playlist.tag_nested': 'تحتوي على قائمة تشغيل',
  'playlist.contains_tip': 'تتضمن هذه القائمة قائمة أخرى، فلا يمكن إضافتها هي إلى قائمة.',
  'playlist.plays_through': 'تُعرض كاملة',
  'playlist.nested_duration_hint': 'تُعرض كل عناصر القائمة المضمّنة، كلٌّ بمدته.',
  'playlist.nest_draft_note': 'لم تُنشر بعد',

  // ---- corp ----
  'corp.hq.slot_not_live': 'لم تُنشر بعد',

  // ---- playlist ----
  'playlist.no_playlists_nestable': 'لا توجد قوائم يمكن إضافتها هنا. القائمة التي تتضمن قائمة أخرى لا يمكن تضمينها من جديد، فالتضمين على مستوى واحد فقط.',
  'playlist.nest_blocked_one': 'هذه القائمة مستخدمة داخل قائمة أخرى، فلا يمكنها أن تتضمن قائمة بدورها. التضمين على مستوى واحد فقط.',
  'playlist.nest_blocked_other': 'هذه القائمة مستخدمة داخل {n} قائمة أخرى، فلا يمكنها أن تتضمن قائمة بدورها. التضمين على مستوى واحد فقط.',
  'playlist.nest_blocked_two': 'هذه القائمة مستخدمة داخل قائمتين أخريين، فلا يمكنها أن تتضمن قائمة بدورها. التضمين على مستوى واحد فقط.',
  'playlist.nest_blocked_few': 'هذه القائمة مستخدمة داخل {n} قوائم أخرى، فلا يمكنها أن تتضمن قائمة بدورها. التضمين على مستوى واحد فقط.',
  'playlist.used_by_one': 'مستخدمة في قائمة',
  'playlist.used_by_other': 'مستخدمة في {n} قائمة',
  'playlist.used_by_two': 'مستخدمة في قائمتين',
  'playlist.used_by_few': 'مستخدمة في {n} قوائم',
  'playlist.used_by_tip_one': 'مضمّنة في قائمة تشغيل أخرى. أزلها منها قبل حذفها.',
  'playlist.used_by_tip_other': 'مضمّنة في {n} قائمة تشغيل أخرى. أزلها منها قبل حذفها.',
  'playlist.used_by_tip_two': 'مضمّنة في قائمتي تشغيل أخريين. أزلها منهما قبل حذفها.',
  'playlist.used_by_tip_few': 'مضمّنة في {n} قوائم تشغيل أخرى. أزلها منها قبل حذفها.',
  'playlist.sort_label': 'الفرز',

  // ---- library ----
  'library.sort.label': 'الفرز',

  // ---- playlist ----
  'playlist.order_label': 'الترتيب',

  // ---- curbside ----
  'curbside.staff.order': 'الطلب',

  // ---- smart ----
  'smart.sort': 'الترتيب',

  // ---- playlist ----
  'playlist.bg_label': 'الخلفية',

  // ---- widget ----
  'widget.field.background': 'الخلفية',

  // ---- slides ----
  'slides.slide.background': 'الخلفية',

  // ---- designer ----
  'designer.background': 'الخلفية',

  // ---- kiosk ----
  'kiosk.background': 'الخلفية',

  // ---- queue ----
  'queue.widget.background': 'الخلفية',

  // ---- curbside ----
  'curbside.widget.background': 'الخلفية',

  // ---- signs ----
  'signs.brand.color1': 'الخلفية',
  'signs.field.bg': 'الخلفية',

  // ---- bi ----
  'bi.w_background': 'الخلفية',

  // ---- playlist ----
  'playlist.bg_screen': 'لون الشاشة',
  'playlist.bg_hint': 'تظهر خلف كل ما تعرضه هذه القائمة بدلًا من لون خلفية كل شاشة. حدد "لون الشاشة" لاستخدام لون كل شاشة.',
  'playlist.transparent_bg': 'شفاف',

  // ---- widget ----
  'widget.field.background_transparent': 'شفاف',

  // ---- playlist ----
  'playlist.transparent_bg_hint': 'يعرض هذه الأداة أو حزمة HTML بخلفية شفافة مهما كان لونها، فيظهر خلفها لون القائمة أو الشاشة أو المنطقة. صفحة الويب داخل أداة الرابط ترسم خلفيتها بنفسها، ولا يغيّر هذا الخيار ذلك.',
  'playlist.transparent_bg_from_slide': 'محدد في الشريحة',
  'playlist.transparent_bg_from_slide_hint': 'الخلفية الشفافة مفعّلة لهذه الشريحة في محرر الشرائح، فتظهر شفافة أينما عُرضت. أوقفها من هناك.',
  'playlist.order.sequential': 'بالترتيب',
  'playlist.order.shuffle': 'عشوائي',
  'playlist.order.weighted': 'عشوائي حسب الوزن',
  'playlist.weight_capped': 'الحد الأقصى للوزن 1000.',
  'playlist.sort_apply': 'تطبيق الترتيب',
  'playlist.sort.manual': 'ترتيب يدوي',
  'playlist.sort.name_asc': 'الاسم (أ-ي)',
  'playlist.sort.name_desc': 'الاسم (ي-أ)',
  'playlist.sort.date_desc': 'الأحدث أولًا',

  // ---- content ----
  'content.sort_newest': 'الأحدث أولًا',

  // ---- smart ----
  'smart.sort_newest': 'الأحدث أولًا',

  // ---- playlist ----
  'playlist.sort.date_asc': 'الأقدم أولًا',

  // ---- content ----
  'content.sort_oldest': 'الأقدم أولًا',

  // ---- smart ----
  'smart.sort_oldest': 'الأقدم أولًا',

  // ---- playlist ----
  'playlist.sort.duration_asc': 'الأقصر أولًا',

  // ---- library ----
  'library.sort.duration_asc': 'الأقصر أولًا',

  // ---- playlist ----
  'playlist.sort.duration_desc': 'الأطول أولًا',

  // ---- library ----
  'library.sort.duration_desc': 'الأطول أولًا',

  // ---- playlist ----
  'playlist.select_all_shown': 'تحديد كل الظاهر',
  'playlist.add_n_selected_one': 'إضافة العنصر المحدد',
  'playlist.add_n_selected_other': 'إضافة {n} عنصر محدد',
  'playlist.add_n_selected_two': 'إضافة العنصرين المحددين',
  'playlist.add_n_selected_few': 'إضافة {n} عناصر محددة',
  'playlist.add_n_selected_many': 'إضافة {n} عنصرًا محددًا',
  'playlist.toast.bulk_added_one': 'تمت إضافة عنصر واحد',
  'playlist.toast.bulk_added_other': 'تمت إضافة {n} عنصر',
  'playlist.toast.bulk_added_two': 'تمت إضافة عنصرين',
  'playlist.toast.bulk_added_few': 'تمت إضافة {n} عناصر',
  'playlist.toast.bulk_added_many': 'تمت إضافة {n} عنصرًا',
  'playlist.toast.bulk_added_partial': 'أُضيف {added} وتم تخطي {skipped} (منتهية الصلاحية، أو معطّلة، أو لم تعد متاحة)',
  'playlist.n_items_one': 'عنصر واحد',
  'playlist.n_items_other': '{n} عنصر',
  'playlist.n_items_two': 'عنصران',
  'playlist.n_items_few': '{n} عناصر',
  'playlist.n_items_many': '{n} عنصرًا',
  'playlist.tab_widgets': 'الأدوات',

  // ---- widget ----
  'widget.title': 'الأدوات',

  // ---- imp ----
  'imp.cat.widgets': 'الأدوات',

  // ---- playlist ----
  'playlist.search_placeholder': 'بحث...',
  'playlist.close': 'إغلاق',

  // ---- schedule ----
  'schedule.peek_close': 'إغلاق',

  // ---- widget ----
  'widget.close': 'إغلاق',

  // ---- templates ----
  'templates.bulk_close': 'إغلاق',

  // ---- creq ----
  'creq.form.set_closed': 'إغلاق',

  // ---- playlist ----
  'playlist.no_content_found': 'لم يُعثر على محتوى',
  'playlist.no_widgets_found': 'لم يُعثر على أدوات',
  'playlist.add_btn': 'إضافة',

  // ---- member_groups ----
  'member_groups.plugin_add_button': 'إضافة',

  // ---- manage_ws ----
  'manage_ws.add_btn': 'إضافة',

  // ---- storage ----
  'storage.form.add': 'إضافة',

  // ---- servers ----
  'servers.add': 'إضافة',

  // ---- playlist ----
  'playlist.replace_item': 'استبدال المحتوى',
  'playlist.replace_modal_title': 'استبدال المحتوى',
  'playlist.duplicate_item': 'تكرار العنصر',
  'playlist.replace_btn': 'استبدال',

  // ---- queue ----
  'queue.dash.rotate': 'استبدال',

  // ---- curbside ----
  'curbside.dash.rotate': 'استبدال',

  // ---- fresh ----
  'fresh.act.replace': 'استبدال',

  // ---- playlist ----
  'playlist.replacing': 'جارٍ الاستبدال…',

  // ---- library ----
  'library.inspector.replacing': 'جارٍ الاستبدال…',

  // ---- playlist ----
  'playlist.toast.item_duplicated': 'تم تكرار العنصر',
  'playlist.toast.item_replaced': 'تم استبدال المحتوى',
  'playlist.adding': 'جارٍ الإضافة...',
  'playlist.added': 'تمت الإضافة',

  // ---- library ----
  'library.inspector.added': 'تمت الإضافة',

  // ---- playlist ----
  'playlist.toast.window_saved': 'تم حفظ فترة العرض. انشر قائمة التشغيل لتصل إلى الأجهزة.',
  'playlist.condition.type_weather': 'الطقس في مكان الشاشة',
  'playlist.condition.type_geo': 'مكان الشاشة (المنطقة الجغرافية)',
  'playlist.condition.weather_hint': 'يستخدم موقع كل شاشة (المحدد في صفحتها)، ويُفحص كل 15 دقيقة. الشاشة التي لا موقع لها تعرض العنصر.',
  'playlist.condition.wx_condition': 'حالة الطقس',

  // ---- data_sources ----
  'data_sources.weather_var_condition': 'حالة الطقس',

  // ---- playlist ----
  'playlist.condition.wx_is': 'هي',

  // ---- smart ----
  'smart.op.has': 'هي',
  'smart.op.is': 'هي',

  // ---- grouprules ----
  'grouprules.op.has': 'هي',
  'grouprules.op.eq': 'هي',

  // ---- playlist ----
  'playlist.condition.wx_is_not': 'ليست',

  // ---- smart ----
  'smart.op.lacks': 'ليست',
  'smart.op.not': 'ليست',
  'smart.op.not_in': 'ليست',

  // ---- grouprules ----
  'grouprules.op.lacks': 'ليست',
  'grouprules.op.neq': 'ليست',

  // ---- playlist ----
  'playlist.condition.wx.clear': 'صحو / مشمس',
  'playlist.condition.wx.cloudy': 'غائم',

  // ---- forecast ----
  'forecast.weather.cloudy': 'غائم',

  // ---- playlist ----
  'playlist.condition.wx.rain': 'مطر',

  // ---- forecast ----
  'forecast.weather.rain': 'مطر',

  // ---- playlist ----
  'playlist.condition.wx.snow': 'ثلج',

  // ---- forecast ----
  'forecast.weather.snow': 'ثلج',

  // ---- playlist ----
  'playlist.condition.wx.storm': 'عاصفة رعدية',
  'playlist.condition.wx.fog': 'ضباب',

  // ---- forecast ----
  'forecast.weather.fog': 'ضباب',

  // ---- playlist ----
  'playlist.condition.geo_hint': 'يُعرض فقط على الشاشات الموجودة داخل المنطقة (أو خارجها). الشاشة التي لا موقع لها لا تعرضه أبدًا.',
  'playlist.condition.geo_within': 'داخل',
  'playlist.condition.geo_outside': 'خارج',
  'playlist.condition.geo_search': 'ابحث عن مكان ليكون المركز، مثل القاهرة',
  'playlist.condition.op_eq': '= يساوي',
  'playlist.condition.op_neq': '≠ لا يساوي',
  'playlist.condition.op_gt': '> أكبر من',
  'playlist.condition.op_gte': '≥ لا يقل عن',
  'playlist.condition.op_lt': '< أصغر من',
  'playlist.condition.op_lte': '≤ لا يزيد عن',
  'playlist.condition.op_truthy': 'له قيمة / صحيح',
  'playlist.condition.path_ph': 'مثال: status أو now.title',
  'playlist.condition.meta_path_ph': 'مثال: dept',
  'playlist.bulk.transition_title': 'إضافة انتقال',
  'playlist.bulk.transition_pick': 'اختر الانتقال الذي يسبق كل عنصر محدد.',
  'playlist.slide_too_short': 'تحتاج الحركات إلى {sec} ث',
  'playlist.slide_too_short_hint': 'تحتاج حركات الدخول والخروج في هذه الشريحة إلى وقت أطول من مدة عرض العنصر، ويتم تخطي أي خروج لا يتسع له الوقت.',
  'playlist.lib.all': 'كل قوائم التشغيل',

  // ---- schedule ----
  'schedule.pick_all_playlists': 'كل قوائم التشغيل',

  // ---- playlist ----
  'playlist.lib.unused': 'قوائم غير مستخدمة',
  'playlist.lib.views_note': 'المضافة حديثًا: آخر {days} من الأيام. غير المستخدمة: ليست على أي شاشة أو مجموعة أو جدار أو جدول، ولا داخل قائمة أخرى.',
  'playlist.lib.search_label': 'البحث في قوائم التشغيل',
  'playlist.lib.search_placeholder': 'البحث في قوائم التشغيل بالاسم',
  'playlist.lib.filter_screens': 'الشاشات',

  // ---- schedule ----
  'schedule.calendars_screens': 'الشاشات',
  'schedule.lib.col_target': 'الشاشات',

  // ---- report ----
  'report.uptime.screens': 'الشاشات',

  // ---- creq ----
  'creq.form.target_screens': 'الشاشات',

  // ---- trigger ----
  'trigger.assign': 'الشاشات',
  'trigger.assigned': 'الشاشات',

  // ---- energy ----
  'energy.tile.screens': 'الشاشات',
  'energy.col.screens': 'الشاشات',

  // ---- fresh ----
  'fresh.screens': 'الشاشات',

  // ---- os_updates ----
  'os_updates.screens.title': 'الشاشات',
  'os_updates.col.members': 'الشاشات',

  // ---- admin ----
  'admin.col.screens': 'الشاشات',
  'admin.plan.screens': 'الشاشات',

  // ---- platform ----
  'platform.overview.devices': 'الشاشات',

  // ---- servers ----
  'servers.tab.fleet': 'الشاشات',

  // ---- corp ----
  'corp.where.col_screens': 'الشاشات',

  // ---- a11y ----
  'a11y.screens': 'الشاشات',

  // ---- billing ----
  'billing.devices': 'الشاشات',

  // ---- exp ----
  'exp.r.screens': 'الشاشات',

  // ---- imp ----
  'imp.step.screens': 'الشاشات',
  'imp.check.screens': 'الشاشات',
  'imp.cat.devices': 'الشاشات',

  // ---- lanfence ----
  'lanfence.scope.screens': 'الشاشات',

  // ---- mixer ----
  'mixer.audio_screens': 'الشاشات',

  // ---- sitecache ----
  'sitecache.assign_screens': 'الشاشات',

  // ---- playlist ----
  'playlist.lib.screens_all': 'على شاشات أو لا',
  'playlist.lib.screens_on': 'معروضة على شاشات',
  'playlist.lib.screens_off': 'ليست على أي شاشة',
  'playlist.lib.status_all': 'منشورة أو مسودة',
  'playlist.lib.status_published': 'منشورة',

  // ---- review ----
  'review.status.published': 'منشورة',

  // ---- creq ----
  'creq.status.published': 'منشورة',

  // ---- corp ----
  'corp.status.published': 'منشورة',

  // ---- playlist ----
  'playlist.lib.filter_kind': 'النوع',

  // ---- platform ----
  'platform.traffic.col_category': 'النوع',

  // ---- playlist ----
  'playlist.lib.kind_all': 'كل الأنواع',
  'playlist.lib.kind_manual': 'منشأة يدويًا',
  'playlist.lib.sort_screens': 'الأكثر شاشات',
  'playlist.lib.sort_items': 'الأكثر عناصر',

  // ---- corp ----
  'corp.hq.slot_max_items': 'الأكثر عناصر',

  // ---- content ----
  'content.upload_resume_prompt': 'هل تريد استئناف رفع {name}؟ سبق رفع {done}% منه.',
  'content.list_truncated': 'هذه المكتبة كبيرة جدًا، ولا يظهر هنا سوى أحدث {n} من الملفات.',
  'content.hold': 'فاصل ثابت',
  'content.type_hold': 'فاصل ثابت',
  'content.hold_desc': 'لا يعرض شيئًا جديدًا طوال مدته: إما يثبّت آخر إطار أو يُظهر شاشة سوداء. يفيد في جعل الشاشات تتناوب على العرض.',
  'content.hold_freeze': 'تثبيت آخر إطار',
  'content.hold_blank': 'شاشة سوداء',

  // ---- sv ----
  'sv.state.blank': 'شاشة فارغة',

  // ---- content ----
  'content.hold_add_btn': 'إضافة فاصل',
  'content.toast.hold_added': 'تمت إضافة الفاصل',
  'content.title': 'مكتبة المحتوى',
  'content.subtitle': 'ارفع ملفات الوسائط وأدرها',
  'content.drop': 'أفلت الملفات هنا، أو انقر لاختيار ملف أو أكثر',
  'content.upload_hint': 'الصيغ المدعومة: MP4 وWebM وAVI وMKV وJPEG وPNG وGIF وWebP وMP3 وM4A وWAV وOGG وFLAC. يتحوّل ملف PDF إلى صورة لكل صفحة، في مجلد وقائمة تشغيل خاصين به.',
  'content.pdf.rendering': 'جارٍ تحويل {name}: الصفحة {done} من {total}',
  'content.pdf.uploading': '{name}: جارٍ رفع الصفحات، {pct}%',
  'content.pdf.playlist_description': 'صفحات {name}، وعددها {count}. أُنشئت من ملف PDF المرفوع.',
  'content.pdf.too_many_pages': 'في ملف PDF هذا {total} من الصفحات، والحد الأقصى {max}.',
  'content.pdf.encode_failed': 'تعذّر تحويل الصفحة',
  'content.toast.pdf_imported': '{name}: أُضيفت الصفحات ({count}) إلى مجلد وقائمة تشغيل بالاسم نفسه',
  'content.toast.pdf_playlist_failed': '{name}: رُفعت الصفحات ({count})، لكن تعذّر إنشاء قائمة التشغيل: {error}',
  'content.upload_progress_named': 'جارٍ رفع {name}...',
  'content.upload_progress_named_pct': 'جارٍ رفع {name}... {pct}%',
  'content.upload_progress_count': 'جارٍ رفع الملفات ({count})...',
  'content.remote_url': 'رابط خارجي',
  'content.type_remote': 'رابط خارجي',
  'content.label_remote_url_field': 'رابط خارجي',
  'content.remote_desc': 'عرض مباشر من رابط، ويوفّر استهلاك شبكتك.',
  'content.remote_url_placeholder': 'https://example.com/video.mp4',
  'content.remote_name_placeholder': 'الاسم الظاهر (اختياري)',
  'content.youtube_name_placeholder': 'الاسم الظاهر (اختياري)',
  'content.remote_add_btn': 'إضافة رابط خارجي',
  'content.youtube_desc': 'اعرض فيديو من YouTube على شاشاتك.',
  'content.youtube_url_placeholder': 'https://youtube.com/watch?v=...',
  'content.youtube_add_btn': 'إضافة فيديو YouTube',
  'content.cloud_docs': 'مستندات Google وMicrosoft',
  'content.cloud_docs_desc': 'اعرض ملف Google Slides أو Docs أو Sheets، أو ملف PowerPoint أو Word أو Excel من OneDrive أو SharePoint. انشره أو شاركه، ثم الصق الرابط (أو كود التضمين). يُضاف كأداة مستند سحابي.',
  'content.cloud_docs_url_placeholder': 'https://docs.google.com/presentation/d/…',
  'content.cloud_docs_name_placeholder': 'الاسم',

  // ---- library ----
  'library.add.name_label': 'الاسم',
  'library.col.name': 'الاسم',
  'library.inspector.name': 'الاسم',

  // ---- layout ----
  'layout.prop.name': 'الاسم',

  // ---- slides ----
  'slides.slide.name': 'الاسم',

  // ---- members ----
  'members.col.name': 'الاسم',
  'members.modal.name_label': 'الاسم',

  // ---- member_groups ----
  'member_groups.name': 'الاسم',

  // ---- templates ----
  'templates.catalog_label': 'الاسم',

  // ---- qr ----
  'qr.f.name': 'الاسم',

  // ---- data_sources ----
  'data_sources.name_label2': 'الاسم',

  // ---- alerts ----
  'alerts.f.name': 'الاسم',

  // ---- review ----
  'review.field.name': 'الاسم',

  // ---- config_copy ----
  'config_copy.field.name': 'الاسم',

  // ---- storage ----
  'storage.col_name': 'الاسم',

  // ---- rooms ----
  'rooms.f_name': 'الاسم',

  // ---- queue ----
  'queue.dash.f_name': 'الاسم',

  // ---- curbside ----
  'curbside.dash.f_name': 'الاسم',

  // ---- signs ----
  'signs.row_label': 'الاسم',
  'signs.field.name': 'الاسم',

  // ---- grouprules ----
  'grouprules.field.name': 'الاسم',

  // ---- trigger ----
  'trigger.name': 'الاسم',

  // ---- social ----
  'social.f_name': 'الاسم',

  // ---- capf ----
  'capf.f.name': 'الاسم',

  // ---- enroll ----
  'enroll.f_name': 'الاسم',
  'enroll.col_name': 'الاسم',

  // ---- passkey ----
  'passkey.name_label': 'الاسم',

  // ---- admin ----
  'admin.plugins.col_name': 'الاسم',
  'admin.plan.name': 'الاسم',

  // ---- corp ----
  'corp.form.name': 'الاسم',

  // ---- bi ----
  'bi.f_name': 'الاسم',

  // ---- exp ----
  'exp.f.name': 'الاسم',
  'exp.f.label': 'الاسم',

  // ---- mixer ----
  'mixer.stream_name': 'الاسم',
  'mixer.channel_name': 'الاسم',

  // ---- sitecache ----
  'sitecache.f.name': 'الاسم',

  // ---- content ----
  'content.cloud_docs_add_btn': 'إضافة مستند',

  // ---- library ----
  'library.add.doc_submit': 'إضافة مستند',

  // ---- content ----
  'content.cloud_docs_default_name': 'مستند',

  // ---- library ----
  'library.add.doc_kind_doc': 'مستند',

  // ---- content ----
  'content.cloud_docs_need_url': 'الصق رابط المستند',
  'content.cloud_docs_added': 'أُضيف إلى الأدوات. أضفه إلى قائمة تشغيل لعرضه',
  'content.cloud_folders_btn': 'مجلدات SharePoint وOneDrive وGoogle Drive وImmich…',
  'content.hls': 'بث مباشر',

  // ---- library ----
  'library.add.src_stream': 'بث مباشر',

  // ---- smart ----
  'smart.type.stream': 'بث مباشر',

  // ---- content ----
  'content.hls_desc': 'بث HLS ‏(.m3u8)، أو كاميرا rtsp:// أو rtsps:// على مشغّلات Android وRaspberry Pi وWindows وMac. تفتح الشاشة الرابط بنفسها، فيمكن أن يكون عنوانًا على الشبكة المحلية، ولا يمر الفيديو عبر ScreenTinker.',
  'content.hls_url_placeholder': 'https://...m3u8  أو  rtsp://user:pass@10.0.0.5/stream',
  'content.hls_name_placeholder': 'اسم القناة (اختياري)',
  'content.hls_add_btn': 'إضافة بث مباشر',
  'content.hdmi_in': 'إدخال مباشر (HDMI IN)',
  'content.hdmi_in_desc': 'اعرض ما هو موصول بمدخل HDMI في الشاشة: جهاز استقبال، أو جهاز ألعاب، أو مشغّل آخر. يعمل فقط على أجهزة Android TV التي فيها مدخل HDMI مثل Fire TV Cube، وتتخطاه الشاشات الأخرى. لا يمكن معاينته أو التقاط صورة له.',
  'content.hdmi_in_first': 'مدخل HDMI الأول',
  'content.hdmi_in_name_placeholder': 'الاسم (اختياري)',

  // ---- cloud_folders ----
  'cloud_folders.name_optional': 'الاسم (اختياري)',

  // ---- content ----
  'content.hdmi_in_add_btn': 'إضافة إدخال مباشر',
  'content.search_placeholder': 'البحث في المحتوى...',
  'content.filter_type_all': 'كل الأنواع',

  // ---- widget ----
  'widget.lib.type_all': 'كل الأنواع',

  // ---- templates ----
  'templates.filter_kind_all': 'كل الأنواع',

  // ---- content ----
  'content.filter_type_video': 'الفيديوهات',

  // ---- creq ----
  'creq.kind.video': 'الفيديوهات',

  // ---- stock ----
  'stock.type_video': 'الفيديوهات',

  // ---- content ----
  'content.filter_type_image': 'الصور',

  // ---- settings ----
  'settings.credits.col_images': 'الصور',

  // ---- creq ----
  'creq.kind.image': 'الصور',

  // ---- ai_guide ----
  'ai_guide.feature.images': 'الصور',

  // ---- content ----
  'content.filter_type_live': 'البث المباشر',
  'content.filter_type_bundle': 'حزمة HTML',
  'content.type_bundle': 'حزمة HTML',
  'content.type_bundle_short': 'حزمة',
  'content.bundle_entry': 'تبدأ من {entry}',
  'content.bundle_skipped': 'تعذّر تضمين بعض الملفات ({n})، فالفيديو والصوت يجب ربطهما لا تضمينهما.',
  'content.bundle_preview_failed': 'تعذّر عرض هذه الحزمة',
  'content.filter_type_web': 'ويب / خارجي',
  'content.sort_name': 'الاسم أ-ي',
  'content.sort_size': 'الأكبر أولًا',
  'content.result_count': 'النتائج: {count}',
  'content.batch_selected': 'المحدد: {count}',
  'content.batch_select_none': 'إلغاء التحديد',
  'content.batch_move_placeholder': 'نقل إلى…',
  'content.batch_delete': 'حذف ({count})',
  'content.batch_delete_confirm': 'انقر مرة أخرى لحذف {count}',
  'content.toast.batch_moved': 'العناصر المنقولة: {count}',
  'content.toast.batch_deleted': 'العناصر المحذوفة: {count}',
  'content.new_folder_btn': '+ مجلد جديد',
  'content.breadcrumb_root': 'كل المحتوى',
  'content.delete_folder_btn': 'حذف المجلد',

  // ---- library ----
  'library.folder.delete': 'حذف المجلد',

  // ---- content ----
  'content.prompt_folder_name': 'اسم المجلد:',
  'content.prompt_rename_folder': 'الاسم الجديد للمجلد:',
  'content.confirm_delete_folder': 'هل تريد حذف هذا المجلد؟ سينتقل ما فيه من محتوى إلى المستوى الرئيسي، وستُحذف المجلدات الفرعية أيضًا.',
  'content.empty_folder_title': 'هذا المجلد فارغ',
  'content.empty_folder_desc': 'اسحب المحتوى إلى هنا، أو استخدم أمر النقل.',
  'content.no_content': 'لا يوجد محتوى بعد',
  'content.no_content_desc': 'ارفع فيديوهات وصورًا للبدء.',
  'content.failed_to_load': 'تعذّر تحميل المحتوى',
  'content.type_hdmi_in': 'مدخل HDMI',
  'content.type_remote_short': 'خارجي',
  'content.btn_edit': 'تعديل',

  // ---- schedule ----
  'schedule.peek_edit': 'تعديل',

  // ---- rooms ----
  'rooms.edit': 'تعديل',

  // ---- fresh ----
  'fresh.act.edit': 'تعديل',

  // ---- os_updates ----
  'os_updates.groups.edit': 'تعديل',

  // ---- wifi ----
  'wifi.edit': 'تعديل',

  // ---- sso ----
  'sso.edit': 'تعديل',

  // ---- admin ----
  'admin.promo.edit': 'تعديل',
  'admin.plan.edit': 'تعديل',

  // ---- bi ----
  'bi.edit': 'تعديل',

  // ---- content ----
  'content.btn_confirm_delete': 'تأكيد الحذف؟',
  'content.btn_deleting': 'جارٍ الحذف...',
  'content.edit_modal_title': 'تعديل المحتوى',
  'content.label_filename': 'اسم الملف / الاسم الظاهر',
  'content.tags_placeholder': 'promo, lobby, spanish',
  'content.tags_hint': 'وسوم تفصل بينها فواصل. يمكن لقائمة التشغيل تخطي العنصر إذا كان يحمل وسمًا أو لا يحمله. تُحفظ مع النسخة المنشورة ليعمل التخطي دون اتصال أيضًا.',
  'content.label_meta': 'البيانات الوصفية',
  'content.meta_placeholder': "dept=sales\nlanguage=en",
  'content.label_mime_type': 'نوع MIME',
  'content.label_folder': 'المجلد',

  // ---- library ----
  'library.inspector.folder': 'المجلد',
  'library.move.legend': 'المجلد',

  // ---- smart ----
  'smart.field.folder': 'المجلد',

  // ---- content ----
  'content.label_expires_at': 'تاريخ الانتهاء',
  'content.expires_hint': 'بعد هذا التاريخ يتوقف عرض العنصر ويُزال من قوائم التشغيل. اتركه فارغًا إذا لم يكن له تاريخ انتهاء.',
  'content.label_unstable_connection': 'اتصال غير مستقر (بحد أقصى 720p)',
  'content.unstable_connection_hint': 'يحدد جودة YouTube بـ 720p كحد أقصى ليقل التقطع على شبكات Wi-Fi الضعيفة. اتركه متوقفًا للجودة الكاملة.',
  'content.label_captions_enabled': 'تفعيل الترجمة النصية',
  'content.label_captions_lang': 'لغة الترجمة النصية',
  'content.captions_hint': 'يُظهر ترجمة YouTube النصية باللغة المختارة على كل الشاشات، بشرط أن تكون متوفرة في الفيديو.',
  'content.label_subtitle_file': 'ملف الترجمة (‎.vtt)',
  'content.label_subtitle_lang': 'لغة الترجمة',
  'content.subtitle_current': 'يوجد ملف ترجمة مرفق. اختر ملفًا جديدًا لاستبداله.',
  'content.subtitle_remove': 'إزالة الترجمة الحالية',
  'content.subtitle_hint': 'ارفع ملف WebVTT ‏(‎.vtt) لإظهار الترجمة على هذا الفيديو في كل الشاشات.',
  'content.label_audio_tracks': 'مسارات الدليل الصوتي',
  'content.audio_tracks_hint': 'أضف مسارًا صوتيًا لكل لغة. يمسح الزوار رمز QR على الشاشة ليسمعوا التعليق على هواتفهم متزامنًا مع الفيديو، مع نص اختياري.',
  'content.audio_guide_enable': 'إظهار رمز QR للدليل الصوتي على الشاشة',
  'content.audio_guide_enable_hint': 'عند التفعيل تُظهر كل شاشة تعرض هذا الفيديو رمز QR بعبارة "Scan for audio guide"، ليسمع الزوار التعليق على هواتفهم. متوقف افتراضيًا، فيمكنك تجهيز المسارات قبل إطلاق الدليل.',
  'content.audio_guide_on': 'تم تفعيل الدليل الصوتي',
  'content.audio_guide_off': 'تم إيقاف الدليل الصوتي',
  'content.audio_language': 'اللغة',

  // ---- settings ----
  'settings.language': 'اللغة',

  // ---- content ----
  'content.audio_default': 'افتراضية',
  'content.audio_has_caption': 'مع نص',
  'content.audio_none': 'لا توجد مسارات صوتية بعد.',
  'content.audio_make_default': 'اللغة الافتراضية',
  'content.audio_file': 'الملف الصوتي',
  'content.audio_caption_file': 'النص المصاحب (‎.vtt، اختياري)',
  'content.audio_add': 'إضافة مسار',
  'content.audio_need_file': 'اختر ملفًا صوتيًا لإضافة مسار.',
  'content.audio_saved': 'تم حفظ المسار الصوتي',
  'content.label_replace_file': 'استبدال الملف',
  'content.replace_file_hint': 'اتركه فارغًا للإبقاء على الملف الحالي',
  'content.folder_root_option': '(المستوى الرئيسي)',
  'content.save_changes': 'حفظ التغييرات',
  'content.show_expired': 'إظهار المنتهية',
  'content.expired_badge': 'منتهي',

  // ---- library ----
  'library.status.expired': 'منتهي',

  // ---- schedule ----
  'schedule.lib.view_expired': 'منتهي',
  'schedule.lib.status_expired': 'منتهي',

  // ---- fresh ----
  'fresh.chip.expired': 'منتهي',

  // ---- enroll ----
  'enroll.state_expired': 'منتهي',

  // ---- trust ----
  'trust.exp.status.expired': 'منتهي',

  // ---- content ----
  'content.expires_label': 'ينتهي في {date}',
  'content.mime.video_mp4': 'فيديو (MP4)',

  // ---- canva ----
  'canva.format_mp4': 'فيديو (MP4)',

  // ---- content ----
  'content.mime.video_webm': 'فيديو (WebM)',
  'content.mime.image_jpeg': 'صورة (JPEG)',
  'content.mime.image_png': 'صورة (PNG)',
  'content.mime.image_gif': 'صورة (GIF)',
  'content.mime.image_webp': 'صورة (WebP)',
  'content.mime.audio_mpeg': 'صوت (MP3)',
  'content.mime.audio_wav': 'صوت (WAV)',
  'content.error_enter_url': 'أدخل رابطًا',
  'content.error_enter_youtube_url': 'أدخل رابط YouTube',
  'content.error_enter_hls_url': 'أدخل رابط بث مباشر (‎.m3u8)',
  'content.error_update_failed': 'فشل التحديث',
  'content.toast.remote_added': 'تمت إضافة المحتوى الخارجي',
  'content.toast.youtube_added': 'تمت إضافة فيديو YouTube',
  'content.toast.hls_added': 'تمت إضافة البث المباشر',
  'content.toast.hdmi_in_added': 'تمت إضافة الإدخال المباشر',
  'content.toast.deleted': 'تم حذف المحتوى',
  'content.toast.updated': 'تم تحديث المحتوى',

  // ---- wall ----
  'wall.toast.content_updated': 'تم تحديث المحتوى',

  // ---- content ----
  'content.toast.uploaded_named': 'تم رفع {name} بنجاح',
  'content.toast.uploaded_count': 'تم رفع الملفات بنجاح ({count})',
  'content.toast.upload_failed_named': 'تعذّر رفع {name}: {error}',
  'content.toast.folder_created_named': 'تم إنشاء المجلد "{name}"',
  'content.toast.folder_renamed': 'تمت إعادة تسمية المجلد',
  'content.toast.folder_deleted': 'تم حذف المجلد',
  'content.toast.moved': 'تم النقل',

  // ---- imp ----
  'imp.screens.moved': 'تم النقل',

  // ---- content ----
  'content.toast.moved_to_root': 'تم النقل إلى المستوى الرئيسي',
  'content.tvsafe.prerotated': 'مُدار مسبقًا للشاشات العمودية',
  'content.tvsafe.prerotated_hint': 'حدد هذا إذا أدرت الفيديو بنفسك ليظهر معتدلًا على شاشة مركّبة عموديًا. تعرضه الشاشات العمودية حينها كما هو دون تدويره مرة أخرى.',
  'content.tvsafe.title': 'نسخة مناسبة للتلفاز:',
  'content.tvsafe.preparing': 'جارٍ التجهيز… لا تستطيع تلفازات Samsung عرض الفيديوهات الطولية مباشرة، لذا يُنشئ ScreenTinker نسخة مناسبة لها تُعرض تلقائيًا عندما تجهز.',
  'content.tvsafe.ready': 'جاهزة. تعرضها تلفازات Samsung تلقائيًا.',
  'content.tvsafe.failed': 'تعذّر إنشاؤها، لذا لا تستطيع تلفازات Samsung عرض هذا الفيديو الطولي بعد.',
  'content.tvsafe.allowance': 'بالانتظار: استُنفد رصيد هذا الشهر من النسخ المناسبة للتلفاز. ستُنشأ الشهر القادم، أو حاول من جديد.',
  'content.image_as_video.title': 'الصورة كفيديو',

  // ---- platform ----
  'platform.image_as_video.title': 'الصورة كفيديو',

  // ---- content ----
  'content.image_as_video.ready': 'تم إنشاؤه',
  'content.image_as_video.preparing': 'قيد التجهيز',

  // ---- trust ----
  'trust.exp.status.running': 'قيد التجهيز',

  // ---- content ----
  'content.image_as_video.not_generated': 'ممكن · يُنشأ عند الحاجة',
  'content.image_as_video.ineligible': 'غير ممكن',
  'content.image_as_video.unavailable': 'غير متاح',
  'content.image_as_video.retry': 'إعادة المحاولة',
  'content.tvsafe.retry': 'إعادة المحاولة',

  // ---- library ----
  'library.retry': 'إعادة المحاولة',

  // ---- imp ----
  'imp.server.retry': 'إعادة المحاولة',

  // ---- content ----
  'content.tvsafe.not_needed': 'غير مطلوبة: لا تحتاج إليها أي شاشة في مساحة العمل هذه.',
  'content.tvsafe.off': 'متوقفة على هذا الخادم، لذا لا تستطيع تلفازات Samsung عرض هذا الفيديو الطولي. اسأل المسؤول.',
  'content.tvsafe.webm_title': 'نسخة WebM للشرائح:',
  'content.tvsafe.webm_preparing': 'جارٍ التجهيز… بعض مشغّلات سطح المكتب لا تستطيع عرض فيديو H.264 داخل شريحة، لذا يُنشئ ScreenTinker نسخة WebM ‏(VP9) لها تُعرض تلقائيًا عندما تجهز.',
  'content.tvsafe.webm_ready': 'جاهزة. تعرضها داخل الشرائح مشغّلات سطح المكتب التي تحتاج إليها.',
  'content.tvsafe.webm_failed': 'تعذّر إنشاؤها، لذا لا تستطيع مشغّلات سطح المكتب التي لا تدعم H.264 عرض هذا الفيديو داخل شريحة بعد.',
  'content.tvsafe.webm_allowance': 'بالانتظار: استُنفد رصيد هذا الشهر من نسخ الفيديو. ستُنشأ الشهر القادم، أو حاول من جديد.',
  'content.tvsafe.h264_allowance': 'بالانتظار: استُنفد رصيد هذا الشهر من نسخ الفيديو. ستُنشأ الشهر القادم، أو حاول من جديد.',
  'content.tvsafe.webm_off': 'متوقفة على هذا الخادم، لذا لا تستطيع مشغّلات سطح المكتب التي لا تدعم H.264 عرض هذا الفيديو داخل شريحة. اسأل المسؤول.',
  'content.tvsafe.h264_title': 'نسخة H.264:',
  'content.tvsafe.h264_preparing': 'جارٍ التجهيز… بعض الشاشات لا تستطيع فك صيغة هذا الفيديو (AV1 أو VP9 أو HEVC)، لذا يُنشئ ScreenTinker نسخة H.264 لها تُعرض تلقائيًا عندما تجهز.',
  'content.tvsafe.h264_ready': 'جاهزة. تعرضها الشاشات التي لا تستطيع فك الأصل.',
  'content.tvsafe.h264_failed': 'تعذّر إنشاؤها، لذا لا يمكن للشاشات التي لا تدعم صيغة هذا الفيديو عرضه بعد.',
  'content.tvsafe.h264_off': 'متوقفة على هذا الخادم، لذا لا يمكن للشاشات التي لا تدعم صيغة هذا الفيديو عرضه. اسأل المسؤول.',
  'content.tvsafe.prerotated_short': 'مُدار مسبقًا',
  'content.tvsafe.prerotated_item_hint': 'ملف الفيديو هذا مُدار مسبقًا للشاشات العمودية، فتعرضه كما هو. هذا إعداد الملف نفسه، ويسري في كل قوائم التشغيل.',
  'content.label_tls_self_signed': 'تستخدم الكاميرا شهادة موقّعة ذاتيًا',
  'content.tls_self_signed_hint': 'لكاميرات rtsps:// التي لم تصدر شهادتها عن جهة موثوقة (شهادة UniFi Protect موقّعة ذاتيًا). تظل الشاشة تشفّر البث، لكنها تتخطى فحص الشهادة لهذه الكاميرا فقط. اتركه متوقفًا إذا كانت شهادة الكاميرا سليمة.',
  'content.fisheye_title': 'كاميرا عين السمكة: عرض صورة عادية',
  'content.fisheye_hint': 'لكاميرات 360°. تقتطع الشاشة مشهدًا مستويًا ومعتدلًا من الصورة الدائرية، وتوجّهه بالتدوير والإمالة والتقريب. لا تتحرك الكاميرا نفسها.',
  'content.fisheye_mount': 'طريقة تركيب الكاميرا',
  'content.fisheye_mount_ceiling': 'تنظر إلى الأسفل (في السقف أو أعلى الجدار)',
  'content.fisheye_mount_floor': 'تنظر إلى الأعلى (على الأرض أو المكتب)',
  'content.fisheye_mount_wall': 'تنظر إلى الأمام (مثبتة على الجدار)',
  'content.fisheye_pan': 'التدوير (°)',
  'content.fisheye_tilt': 'الإمالة (°)',
  'content.fisheye_zoom': 'التقريب: مجال الرؤية (°)',
  'content.fisheye_lens_settings': 'العدسة',
  'content.fisheye_lens': 'زاوية العدسة (°)',
  'content.fisheye_rotation': 'التعديل الأفقي (°)',
  'content.fisheye_touch': 'السماح بتحريك المشهد باللمس على الشاشة',
  'content.fisheye_live': 'توجيه مباشر على شاشة',
  'content.fisheye_live_none': 'بلا شاشة',
  'content.fisheye_reset': 'العرض المحفوظ',
  'content.fisheye_live_hint': 'تحريك المؤشرات يحرّك المشهد على تلك الشاشة الآن. زر "حفظ التغييرات" يجعله المشهد الذي تبدأ به كل الشاشات.',
  'content.fisheye_live_unsupported': 'لا يدعم مشغّل تلك الشاشة هذا بعد: حدّثه أو اختر شاشة أخرى.',
  'content.fisheye_live_offline': 'تلك الشاشة غير متصلة.',
  'content.stream_password_hidden_hint': 'تظهر كلمة مرور الكاميرا كنجوم، ولا تُرسل إلا إلى الشاشات التي تعرض هذا البث. اترك النجوم للإبقاء عليها، أو اكتب كلمة جديدة.',
  'content.tvsafe.h264_everywhere_preparing': 'جارٍ التجهيز… لا تستطيع أي شاشة عرض فيديو {codec} كما هو، لذا يُنشئ ScreenTinker نسخة H.264 تعرضها الشاشات عندما تجهز.',
  'content.tvsafe.h264_everywhere_ready': 'جاهزة. تعرض الشاشات نسخة H.264 هذه بدلًا من أصل {codec}.',
  'content.tvsafe.h264_everywhere_failed': 'تعذّر إنشاؤها، ولا تستطيع أي شاشة عرض فيديو {codec} كما هو. صدّر الفيديو بصيغة MP4 ‏(H.264) وارفعه.',
  'content.tvsafe.h264_everywhere_off': 'نسخ الفيديو متوقفة على هذا الخادم، ولا تستطيع أي شاشة عرض فيديو {codec} كما هو. صدّر الفيديو بصيغة MP4 ‏(H.264) وارفعه، أو اسأل المسؤول.',

  // ---- library ----
  'library.actions_for': 'المزيد من الإجراءات لـ {name}',
  'library.add.advanced': 'متقدم',

  // ---- ai_guide ----
  'ai_guide.setup.advanced': 'متقدم',

  // ---- library ----
  'library.add.browse': 'تصفّح الملفات',
  'library.add.canva_dest_note': 'تُحفظ الصفحات المستوردة في {folder}.',
  'library.add.change': 'تغيير',

  // ---- widget ----
  'widget.dir.change': 'تغيير',

  // ---- menu ----
  'menu.change': 'تغيير',

  // ---- corp ----
  'corp.where.change': 'تغيير',

  // ---- library ----
  'library.add.connect_source': 'ربط مصدر',
  'library.add.dest_title': 'اختيار الوجهة',
  'library.add.dest_use': 'استخدام هذا المجلد',
  'library.add.destination': 'الوجهة:',
  'library.add.discard_no': 'متابعة التعديل',
  'library.inspector.discard_no': 'متابعة التعديل',
  'library.add.discard_text': 'كتبت في نموذج لم تتم إضافته بعد. إذا أغلقت الآن فسيضيع ما كتبته.',
  'library.add.discard_title': 'هل تريد تجاهل ما أدخلته؟',
  'library.add.doc_choice': 'ما الذي تريد ربطه؟',
  'library.add.doc_folder': 'مجلد من SharePoint أو OneDrive أو Google Drive أو الخادم',
  'library.add.doc_folder_desc': 'تبقى الصور والفيديوهات والملفات الصوتية في المجلد متزامنة مع المكتبة.',
  'library.add.doc_folder_more': 'تتطلب مزامنة المجلدات ربط مؤسستك بـ Microsoft 365 أو Google Drive من الإعدادات بواسطة مسؤول، أو تفعيل مجلدات الخادم بواسطة من يديره. تصل الملفات المتزامنة إلى المكتبة وتبقى محدّثة.',
  'library.add.doc_folder_open': 'فتح مزامنة المجلدات',
  'library.add.doc_help': 'انشر الملف أو شاركه، ثم الصق رابطه أو كود التضمين.',
  'library.add.doc_kind_sheet': 'جدول بيانات',
  'library.add.doc_kind_slides': 'عرض تقديمي',
  'library.add.doc_label': 'رابط المستند أو كود التضمين',
  'library.add.doc_name_help': 'الاسم الذي يظهر به في قوائم التشغيل.',
  'library.add.doc_one': 'مستند أو عرض تقديمي واحد',
  'library.add.doc_one_desc': 'ملف Google Slides أو Docs أو Sheets، أو ملف PowerPoint أو Word أو Excel مشارَك من OneDrive أو SharePoint.',
  'library.add.doc_recognised': 'تم التعرف على: {what}',
  'library.add.doc_widget_note': 'يُضاف المستند كأداة مستند سحابي تعرض النسخة الحية من الموقع نفسه، لذا يظهر ضمن الأدوات وفي قوائم التشغيل، لا كملف في هذه المكتبة، وليس له مجلد.',
  'library.add.err_choose_type': 'لا يوضح الرابط نوع الوسائط. اختر النوع.',
  'library.add.err_http_url': 'أدخل رابطًا يبدأ بـ http:// أو https://.',
  'library.add.err_name': 'أدخل اسمًا.',
  'library.folder.err_name': 'أدخل اسمًا.',

  // ---- admin ----
  'admin.plan.err_name': 'أدخل اسمًا.',

  // ---- library ----
  'library.add.err_stream': 'أدخل رابط HLS ‏(‎.m3u8) أو عنوان rtsp:// أو rtsps://.',
  'library.add.err_youtube': 'هذا ليس رابط فيديو من YouTube.',
  'library.add.failed': 'لم تنجح العملية.',

  // ---- sso ----
  'sso.only_failed': 'لم تنجح العملية.',

  // ---- admin ----
  'admin.sso_only.failed': 'لم تنجح العملية.',

  // ---- library ----
  'library.add.hdmi_default_name': 'مدخل HDMI',
  'library.add.src_hdmi': 'مدخل HDMI',
  'library.type.hdmi': 'مدخل HDMI',
  'library.add.hdmi_port': 'المدخل',

  // ---- mixer ----
  'mixer.sect_input': 'المدخل',

  // ---- library ----
  'library.add.hdmi_requires': 'يتطلب شاشة فيها مدخل HDMI.',
  'library.add.hold_note': 'تبحث عن فاصل ثابت؟ إنه خطوة في قائمة التشغيل: افتح قائمة واختر "إضافة فاصل ثابت".',
  'library.add.lede': 'اختر طريقة إضافة المحتوى إلى مكتبتك.',
  'library.add.looks_stream': 'يبدو أن هذا بث مباشر.',
  'library.add.looks_youtube': 'يبدو أن هذا رابط YouTube.',
  'library.add.media_type': 'نوع الوسائط',
  'library.add.name_from_link': 'اتركه فارغًا لاستخدام آخر جزء من الرابط.',
  'library.add.preview_alt': 'معاينة الوسائط المرتبطة',
  'library.add.preview_https_only': 'لا تتوفر معاينة هنا لروابط http، لكن الشاشات تستطيع عرضها.',
  'library.add.required': '(مطلوب)',
  'library.add.src_canva': 'Canva',

  // ---- canva ----
  'canva.title': 'Canva',

  // ---- trust ----
  'trust.int.canva': 'Canva',
  'trust.feature.canva': 'Canva',

  // ---- library ----
  'library.add.src_canva_connect': 'ربط حسابك في Canva',
  'library.add.src_canva_desc': 'استيراد تصميم من Canva',
  'library.add.src_canva_setup': 'إعداد Canva لمؤسستك',
  'library.add.src_doc': 'Google / Microsoft',
  'library.add.src_doc_desc': 'ربط مستند أو عرض تقديمي',
  'library.add.src_hdmi_desc': 'عرض مدخل فيديو موصول',
  'library.add.src_stream_desc': 'ربط مصدر بث',
  'library.add.src_url': 'رابط وسائط',
  'library.add.src_url_desc': 'رابط لوسائط منشورة على الإنترنت',
  'library.add.src_youtube_desc': 'إضافة فيديو من YouTube',
  'library.add.stream_label': 'عنوان البث',
  'library.add.stream_no_preview': 'تفتح الشاشة البث المباشر بنفسها، لذا لا تتوفر معاينة هنا.',
  'library.add.stream_submit': 'إضافة البث',
  'library.add.title': 'إضافة محتوى',
  'library.add_content': 'إضافة محتوى',
  'library.add.type_choose': 'اختر النوع',
  'library.add.type_detected': 'النوع كما يظهر من الرابط: {type}',
  'library.add.type_help': 'تختار الشاشات المشغّل المناسب بناءً على النوع. يُعرف تلقائيًا من امتداد الملف إن وُجد في الرابط.',
  'library.add.upload_drop': 'أفلت الملفات هنا أو',
  'library.add.upload_pdf_note': 'يتحوّل ملف PDF إلى صورة لكل صفحة، في مجلد وقائمة تشغيل يحملان اسمه.',
  'library.add.upload_title': 'رفع ملفات',
  'library.empty.upload': 'رفع ملفات',
  'library.add.upload_types': 'صور وفيديوهات وملفات صوتية وPDF وحزم HTML ‏(‎.zip)',
  'library.add.url_help': 'رابط http أو https مباشر لصورة أو فيديو أو ملف صوتي، تجلبه الشاشة من مكانه.',
  'library.add.url_label': 'رابط الوسائط',
  'library.add.url_submit': 'إضافة الوسائط',
  'library.add.use_stream': 'إضافته كبث مباشر',
  'library.add.use_youtube': 'إضافته كفيديو YouTube',
  'library.add.youtube_help': 'رابط مشاهدة أو مشاركة أو Shorts أو تضمين، أو معرّف الفيديو المكوّن من 11 حرفًا.',
  'library.add.youtube_label': 'رابط YouTube',
  'library.add.youtube_name_help': 'اتركه فارغًا لاستخدام عنوان الفيديو نفسه.',
  'library.add.youtube_submit': 'إضافة الفيديو',
  'library.add.youtube_thumb_alt': 'صورة مصغرة لفيديو YouTube',
  'library.and_more': 'و{count} غيرها',
  'library.bulk.clear': 'مسح التحديد',

  // ---- templates ----
  'templates.bulk_clear': 'مسح التحديد',

  // ---- platform ----
  'platform.cleanup.pick_none': 'مسح التحديد',

  // ---- library ----
  'library.bulk.failed_none': 'لم يتغير شيء: {error}',
  'library.bulk.move': 'نقل',

  // ---- mixer ----
  'mixer.cam_move': 'نقل',

  // ---- library ----
  'library.bulk.moved': 'تم النقل إلى {folder} ({count}).',
  'library.bulk.moved_root': 'تم النقل إلى المستوى الرئيسي للمكتبة ({count}).',
  'library.bulk.select_page': 'تحديد كل ما في هذه الصفحة ({count})',
  'library.bulk.selected_one': 'عنصر واحد محدد',
  'library.bulk.selected_other': '{count} عنصر محدد',
  'library.bulk.selected_two': 'عنصران محددان',
  'library.bulk.selected_few': '{count} عناصر محددة',
  'library.bulk.selected_many': '{count} عنصرًا محددًا',
  'library.chip.label': 'عوامل التصفية النشطة',
  'library.chip.remove': 'إزالة عامل التصفية: {what}',
  'library.chip.search': 'البحث: {q}',
  'library.chip.status': 'الحالة: {v}',
  'library.chip.type': 'النوع: {v}',
  'library.chip.usage': 'الاستخدام: {v}',
  'library.clear_filters': 'مسح التصفية',

  // ---- templates ----
  'templates.clear_filters': 'مسح التصفية',

  // ---- library ----
  'library.col.actions': 'الإجراءات',

  // ---- settings ----
  'settings.user.col_actions': 'الإجراءات',

  // ---- admin ----
  'admin.col.actions': 'الإجراءات',

  // ---- library ----
  'library.col.dimensions': 'الأبعاد',
  'library.col.type': 'النوع',
  'library.filter.type_label': 'النوع',

  // ---- layout ----
  'layout.prop.type': 'النوع',

  // ---- widget ----
  'widget.lib.filter_type': 'النوع',

  // ---- templates ----
  'templates.filter_kind': 'النوع',

  // ---- storage ----
  'storage.col_type': 'النوع',

  // ---- smart ----
  'smart.field.type': 'النوع',

  // ---- exp ----
  'exp.f.kind': 'النوع',

  // ---- library ----
  'library.col.used_in': 'مستخدم في',
  'library.inspector.used_in': 'مستخدم في',
  'library.confirm': 'تأكيد',

  // ---- corp ----
  'corp.where.confirm': 'تأكيد',

  // ---- library ----
  'library.count_one': 'عنصر واحد',
  'library.count_other': '{count} عنصر',
  'library.count_two': 'عنصران',
  'library.count_few': '{count} عناصر',
  'library.count_many': '{count} عنصرًا',
  'library.delete.confirm_one': 'حذف',
  'library.delete.confirm_other': 'حذف {count} عنصر',
  'library.delete.confirm_two': 'حذف عنصرين',
  'library.delete.confirm_few': 'حذف {count} عناصر',
  'library.delete.confirm_many': 'حذف {count} عنصرًا',
  'library.delete.devices': 'تم تحديث الشاشات التي تستخدمه.',
  'library.delete.done_one': 'تم الحذف.',
  'library.delete.done_other': 'تم حذف {count} عنصر.',
  'library.delete.done_two': 'تم حذف عنصرين.',
  'library.delete.done_few': 'تم حذف {count} عناصر.',
  'library.delete.done_many': 'تم حذف {count} عنصرًا.',
  'library.delete.no_impact': 'هذا المحتوى غير مستخدم في أي مكان.',
  'library.delete.permanent': 'لا يمكن التراجع عن هذا.',
  'library.delete.title_one': 'هل تريد حذف "{name}"؟',
  'library.delete.title_other': 'هل تريد حذف {count} عنصر؟',
  'library.delete.title_two': 'هل تريد حذف عنصرين؟',
  'library.delete.title_few': 'هل تريد حذف {count} عناصر؟',
  'library.delete.title_many': 'هل تريد حذف {count} عنصرًا؟',
  'library.drop_to': 'أفلت الملفات لرفعها إلى {folder}',
  'library.empty.drop': 'أو أفلت الملفات في أي مكان هنا.',
  'library.empty.folder_desc': 'أفلت الملفات هنا لرفعها إلى هذا المجلد، أو انقل إليه محتوى من مجلد آخر.',
  'library.empty.lede': 'ارفع صورًا أو فيديوهات أو ملفات صوتية أو PDF، أو اربط مصدرًا مثل YouTube أو بث مباشر.',
  'library.empty.no_match': 'لا يوجد محتوى مطابق',
  'library.empty.no_match_desc': 'جرّب بحثًا آخر أو امسح عوامل التصفية.',
  'library.empty.recent': 'لم يُضف شيء حديثًا',
  'library.empty.recent_desc': 'لم يُضف شيء خلال آخر {days} من الأيام.',
  'library.empty.unused': 'كل المحتوى مستخدم',
  'library.empty.unused_desc': 'كل المحتوى مستخدم في قائمة تشغيل أو جدار أو جدول أو أداة أو شريحة.',
  'library.filter.audio': 'ملفات صوتية',
  'library.type.audio': 'ملفات صوتية',

  // ---- smart ----
  'smart.type.audio': 'ملفات صوتية',

  // ---- mixer ----
  'mixer.section.audio': 'ملفات صوتية',
  'mixer.audio': 'ملفات صوتية',

  // ---- library ----
  'library.filter.hdmi': 'مداخل HDMI',
  'library.filter.hold': 'الفواصل الثابتة',
  'library.filter.status_all': 'أي حالة',
  'library.filter.usage_all': 'مستخدم أو غير مستخدم',
  'library.filter.usage_label': 'الاستخدام',
  'library.filter.used': 'مستخدم',

  // ---- trust ----
  'trust.int.col.count': 'مستخدم',

  // ---- library ----
  'library.filters_label': 'التصفية',

  // ---- player_debug ----
  'player_debug.filters': 'التصفية',

  // ---- library ----
  'library.folder.actions': 'إجراءات المجلد {name}',
  'library.folder.create': 'إنشاء المجلد',
  'library.folder.delete_title': 'هل تريد حذف "{name}"؟',
  'library.folder.inside': 'داخل',
  'library.folder.name': 'اسم المجلد',
  'library.folder.new_sub': 'مجلد جديد بداخله',
  'library.folder.new_title': 'مجلد جديد',
  'library.nav.new_folder': 'مجلد جديد',
  'library.folder.rename_title': 'إعادة تسمية المجلد',
  'library.heic.badge': 'قد لا يُعرض على معظم الشاشات',
  'library.heic.hint': 'هذه صورة HEIC (الصيغة الافتراضية في iPhone)، ولا تعرضها إلا مشغّلات Android 9 والأحدث، وتتخطاها الشاشات الأخرى. صدّرها بصيغة JPEG وارفعها بدلًا منها (في iPhone: الإعدادات > الكاميرا > التنسيقات > الأكثر توافقًا، أو شارك الصورة بصيغة JPEG)، أو أضفها إلى ألبوم Immich متزامن هنا فيحوّلها إلى JPEG.',
  'library.heic.playlist_added': 'بعض الصور المضافة بصيغة HEIC (الافتراضية في iPhone)، ولا تعرضها إلا مشغّلات Android 9 والأحدث. صدّرها بصيغة JPEG لبقية الشاشات.',
  'library.inspector.add_tag': 'إضافة وسم',
  'library.inspector.add_tag_ph': 'وسم جديد',
  'library.inspector.also_used': 'مستخدم أيضًا في: {list}.',
  'library.inspector.attention_note': 'فشلت آخر مزامنة من Canva. أعد ربط Canva أو أعد المزامنة من قائمة الإجراءات.',
  'library.inspector.audio_tracks_failed': 'تعذّر تحميل مسارات الدليل الصوتي.',
  'library.inspector.bundle_open': 'فتح المعاينة',
  'library.inspector.bundle_prev': 'تعمل حزمة HTML كصفحة مستقلة.',
  'library.inspector.close': 'إغلاق تفاصيل المحتوى',
  'library.inspector.detail_enabled': 'مفعّل',

  // ---- settings ----
  'settings.on': 'مفعّل',

  // ---- alerts ----
  'alerts.f.enabled': 'مفعّل',

  // ---- config_copy ----
  'config_copy.on': 'مفعّل',

  // ---- capf ----
  'capf.f.enabled': 'مفعّل',

  // ---- corp ----
  'corp.where.col_on': 'مفعّل',
  'corp.em.active': 'مفعّل',
  'corp.em.enabled': 'مفعّل',

  // ---- trust ----
  'trust.tel.on': 'مفعّل',

  // ---- sv ----
  'sv.f.enabled': 'مفعّل',

  // ---- library ----
  'library.inspector.discard_text': 'لم تُحفظ تغييراتك على "{name}".',
  'library.inspector.discard_title': 'هل تريد تجاهل تغييراتك؟',
  'library.inspector.discard_yes': 'تجاهل التغييرات',
  'library.inspector.elsewhere_corporate': 'محتوى احتياطي في أماكن المقر الرئيسي ({count})',
  'library.inspector.elsewhere_schedules': 'مواعيد في الجدول ({count})',
  'library.inspector.elsewhere_screens': 'محتوى افتراضي لشاشات ({count})',
  'library.inspector.elsewhere_slides': 'عروض شرائح ({count})',
  'library.inspector.elsewhere_walls': 'جدران فيديو ({count})',
  'library.inspector.elsewhere_widgets': 'أدوات ({count})',
  'library.inspector.err_name': 'لا يمكن ترك الاسم فارغًا.',

  // ---- org_rename ----
  'org_rename.empty': 'لا يمكن ترك الاسم فارغًا.',

  // ---- library ----
  'library.inspector.file_attached': 'مرفق',

  // ---- noc ----
  'noc.col.attached': 'مرفق',

  // ---- library ----
  'library.inspector.file_not_attached': 'لا يوجد',

  // ---- templates ----
  'templates.image_clear': 'لا يوجد',

  // ---- data_sources ----
  'data_sources.auth_none': 'لا يوجد',

  // ---- enroll ----
  'enroll.none_option': 'لا يوجد',

  // ---- exp ----
  'exp.f.none': 'لا يوجد',

  // ---- mixer ----
  'mixer.none': 'لا يوجد',
  'mixer.audio_none_opt': 'لا يوجد',

  // ---- library ----
  'library.inspector.linked': 'رابط',
  'library.inspector.no_tags': 'بلا وسوم',
  'library.inspector.noprev_hdmi': 'يعرض مدخل HDMI في الشاشة نفسها، ولا يمكن لغيرها عرضه، لذا لا تتوفر معاينة هنا.',
  'library.inspector.noprev_hold': 'لا يعرض الفاصل الثابت شيئًا جديدًا طوال مدته، لذا لا يوجد ما يمكن معاينته.',
  'library.inspector.noprev_http': 'لا تتوفر معاينة لروابط http في لوحة التحكم، لكن الشاشات تستطيع عرضها.',
  'library.inspector.noprev_live': 'تفتح الشاشة البث المباشر بنفسها، وغالبًا على شبكتها الخاصة، لذا لا تتوفر معاينة هنا.',
  'library.inspector.not_used': 'غير مستخدم في أي قائمة تشغيل أو جدار أو جدول أو أداة أو شريحة.',
  'library.inspector.read_only': 'يمكنك الاطلاع على هذا المحتوى دون تغييره.',
  'library.inspector.remove_tag': 'إزالة الوسم {tag}',
  'library.inspector.replace': 'استبدال الملف',
  'library.inspector.replace_yes': 'استبدال الملف',
  'library.inspector.replace_text': 'سيعرض "{name}" الملف {file} من الآن فصاعدًا. يبقى في كل قوائم التشغيل التي تستخدمه، ولا حاجة إلى إضافته من جديد.',
  'library.inspector.replace_title': 'هل تريد استبدال الملف؟',
  'library.inspector.replaced': 'تم استبدال الملف، وستحصل الشاشات على الملف الجديد.',
  'library.inspector.review_note': 'يوجد تغيير على هذا المحتوى بانتظار المراجعة. تواصل الشاشات عرض النسخة الموافق عليها حتى يُنشر.',
  'library.inspector.size': 'الحجم',

  // ---- designer ----
  'designer.prop.size': 'الحجم',

  // ---- trust ----
  'trust.exp.col.size': 'الحجم',

  // ---- library ----
  'library.inspector.smart': 'قائمة تشغيل ذكية',
  'library.inspector.source': 'المصدر',

  // ---- widget ----
  'widget.lib.filter_source': 'المصدر',

  // ---- slides ----
  'slides.ds_image.source': 'المصدر',

  // ---- data_sources ----
  'data_sources.source_label2': 'المصدر',

  // ---- capf ----
  'capf.f.source': 'المصدر',

  // ---- platform ----
  'platform.funnel.col.source': 'المصدر',

  // ---- library ----
  'library.inspector.title': 'تفاصيل المحتوى',
  'library.inspector.tls_self_signed': 'التحقق من شهادة TLS',
  'library.inspector.unsaved': 'تغييرات غير محفوظة',
  'library.inspector.usage_failed': 'تعذّر تحميل أماكن استخدام هذا المحتوى.',
  'library.inspector.used_in_one': 'مستخدم في قائمة تشغيل واحدة',
  'library.inspector.used_in_other': 'مستخدم في {count} قائمة تشغيل',
  'library.inspector.used_in_two': 'مستخدم في قائمتي تشغيل',
  'library.inspector.used_in_few': 'مستخدم في {count} قوائم تشغيل',
  'library.inspector.yt_play': 'تشغيل المعاينة (بلا صوت)',
  'library.menu.add_playlist': 'إضافة إلى قائمة تشغيل…',
  'library.menu.delete': 'حذف…',
  'library.menu.details': 'فتح التفاصيل',
  'library.menu.edit': 'تعديل التفاصيل…',
  'library.menu.expiry': 'تحديد تاريخ الانتهاء…',
  'library.menu.move': 'نقل إلى مجلد…',
  'library.menu.preview': 'معاينة كاملة',
  'library.move.choose': 'اختر مجلدًا.',
  'library.move.ok': 'نقل إلى هنا',
  'library.move.title_one': 'نقل "{name}"',
  'library.move.title_other': 'نقل {count} عنصر',
  'library.move.title_two': 'نقل عنصرين',
  'library.move.title_few': 'نقل {count} عناصر',
  'library.move.title_many': 'نقل {count} عنصرًا',
  'library.nav.all': 'كل المحتوى',

  // ---- schedule ----
  'schedule.pick_all_content': 'كل المحتوى',

  // ---- library ----
  'library.nav.collapse': 'إخفاء المجلدات داخل {name}',
  'library.nav.expand': 'إظهار المجلدات داخل {name}',
  'library.nav.folders': 'المجلدات',
  'library.nav.label': 'المكتبة',

  // ---- templates ----
  'templates.tab_library': 'المكتبة',

  // ---- library ----
  'library.nav.recent': 'المضافة حديثًا',
  'library.nav.recent_note': 'المضافة حديثًا: آخر {days} من الأيام.',
  'library.nav.root': 'المستوى الرئيسي',
  'library.nav.unused': 'غير المستخدمة',
  'library.usage.unused': 'غير المستخدمة',

  // ---- widget ----
  'widget.lib.unused_badge': 'غير المستخدمة',

  // ---- library ----
  'library.next_page': 'الصفحة التالية',

  // ---- storage ----
  'storage.next_page': 'الصفحة التالية',

  // ---- library ----
  'library.page_n': 'الصفحة {n}',

  // ---- canva ----
  'canva.page_n': 'الصفحة {n}',

  // ---- library ----
  'library.pages': 'الصفحات',

  // ---- member_groups ----
  'member_groups.page_access': 'الصفحات',

  // ---- orgov ----
  'orgov.pages': 'الصفحات',

  // ---- library ----
  'library.pdf.explain': 'لا يُحفظ ملف PDF بصيغته، بل تتحول كل صفحة إلى صورة في مجلد جديد، وتعرض قائمة تشغيل الصفحات بالترتيب:',
  'library.pdf.ok': 'رفع',
  'library.pdf.others': 'تُرفع الملفات الأخرى ({count}) كما هي.',
  'library.pdf.result': 'المجلد "{folder}" وقائمة التشغيل "{playlist}"، في {where}',
  'library.pdf.title_one': 'هل تريد رفع ملف PDF؟',
  'library.pdf.title_other': 'هل تريد رفع {count} ملف PDF؟',
  'library.pdf.title_two': 'هل تريد رفع ملفي PDF؟',
  'library.pdf.title_few': 'هل تريد رفع {count} ملفات PDF؟',
  'library.playlist.choose': 'اختر قائمة تشغيل.',
  'library.playlist.done': 'تمت الإضافة إلى {playlist} ({count}).',
  'library.playlist.done_draft': 'تمت الإضافة إلى {playlist} ({count}). تعرضها الشاشات بعد نشر قائمة التشغيل.',
  'library.playlist.failed': 'لم يُضف شيء: {error}',
  'library.playlist.filter': 'البحث عن قائمة تشغيل',
  'library.playlist.go': 'الانتقال إلى قوائم التشغيل',
  'library.playlist.none': 'لا توجد قائمة تشغيل يمكن الإضافة إليها بعد.',
  'library.playlist.note': 'تُضاف العناصر في النهاية. القوائم الذكية تختار محتواها بنفسها، لذا لا تظهر هنا.',
  'library.playlist.partial_text': 'عناصر لم تُضف ({count}):',
  'library.playlist.partial_title': 'أُضيف {added} إلى {playlist}',
  'library.playlist.title': 'إضافة إلى قائمة تشغيل ({count})',
  'library.prev_page': 'الصفحة السابقة',
  'library.results_label': 'المحتوى في {where}',
  'library.root': 'المستوى الرئيسي للمكتبة',
  'library.search_all_note': 'يشمل البحث كل المحتوى، لا هذا المجلد فقط.',
  'library.search_label': 'البحث في المحتوى',
  'library.search_placeholder': 'البحث بالاسم أو الوسم',
  'library.select_item': 'تحديد {name}',

  // ---- rlib ----
  'rlib.select_item': 'تحديد {name}',

  // ---- library ----
  'library.selection_cleared': 'تم مسح التحديد.',
  'library.showing_one': 'يظهر عنصر واحد',
  'library.showing': 'يظهر {from}–{to} من أصل {total}',
  'library.sort.dims_asc': 'الأبعاد: الأصغر أولًا',
  'library.sort.dims_desc': 'الأبعاد: الأكبر أولًا',
  'library.sort.name_desc': 'الاسم ي-أ',
  'library.sort.size_asc': 'الأصغر أولًا',
  'library.sort.type': 'النوع أ-ي',
  'library.sort.type_desc': 'النوع ي-أ',
  'library.status.attention': 'إعادة الربط',

  // ---- imp ----
  'imp.step.reconnect': 'إعادة الربط',

  // ---- library ----
  'library.status.ready': 'جاهز',
  'library.upload.ready': 'جاهز',

  // ---- trust ----
  'trust.exp.status.ready': 'جاهز',

  // ---- library ----
  'library.status.review': 'قيد المراجعة',
  'library.tag.add_label': 'إضافة وسوم',
  'library.tag.done': 'تم تحديث وسوم العناصر ({count}).',
  'library.tag.nothing': 'أضف وسمًا أو اختر وسمًا لإزالته.',
  'library.tag.remove_label': 'إزالة وسوم',
  'library.tag.title': 'وسوم العناصر المحددة ({count})',
  'library.toolbar_label': 'البحث في المحتوى وتصفيته',
  'library.type.live': 'بث',

  // ---- onvif ----
  'onvif.stream_label': 'بث',

  // ---- library ----
  'library.upload.cancel_named': 'إلغاء رفع {name}',
  'library.upload.cancelled': 'تم الإلغاء',

  // ---- review ----
  'review.status.cancelled': 'تم الإلغاء',

  // ---- platform ----
  'platform.feedback.trigger.cancelled': 'تم الإلغاء',

  // ---- imp ----
  'imp.status.cancelled': 'تم الإلغاء',
  'imp.cancelled.title': 'تم الإلغاء',

  // ---- migrate ----
  'migrate.status.cancelled': 'تم الإلغاء',

  // ---- library ----
  'library.upload.collapse': 'إخفاء قائمة الرفع',
  'library.upload.dismiss_named': 'إخفاء {name}',
  'library.upload.expand': 'إظهار قائمة الرفع',
  'library.upload.failed': 'فشل: {error}',
  'library.upload.failed_generic': 'لم يكتمل الرفع.',
  'library.upload.pdf_unavailable': 'استيراد PDF غير متاح في هذه الصفحة.',
  'library.upload.processing': 'قيد المعالجة',
  'library.upload.queued': 'بالانتظار',

  // ---- creq ----
  'creq.status.pending': 'بالانتظار',

  // ---- curbside ----
  'curbside.staff.status_waiting': 'بالانتظار',

  // ---- social ----
  'social.tab_pending': 'بالانتظار',

  // ---- platform ----
  'platform.att.col_waiting': 'بالانتظار',

  // ---- trust ----
  'trust.exp.status.queued': 'بالانتظار',

  // ---- imp ----
  'imp.screens.waiting': 'بالانتظار',

  // ---- migrate ----
  'migrate.status.queued': 'بالانتظار',

  // ---- library ----
  'library.upload.resume_no': 'البدء من جديد',
  'library.upload.resume_title': 'هل تريد استئناف الرفع؟',
  'library.upload.retry': 'إعادة المحاولة',
  'library.upload.retry_named': 'إعادة محاولة {name}',
  'library.upload.started': 'جارٍ رفع الملفات ({count}) إلى {folder}.',
  'library.upload.summary_active': '{active} من {total} قيد الرفع',
  'library.upload.summary_done': 'كلها جاهزة ({ready})',
  'library.upload.summary_failed': 'فشل {failed}، وجاهز {ready}',
  'library.upload.title': 'عمليات الرفع',

  // ---- platform ----
  'platform.att.col_uploads': 'عمليات الرفع',

  // ---- library ----
  'library.upload.to_folder': 'إلى {folder}',
  'library.upload.uploading': 'جارٍ الرفع، {pct}%',
  'library.usage.elsewhere': 'مستخدم (خارج قوائم التشغيل)',
  'library.usage.playlists_one': 'قائمة تشغيل واحدة',
  'library.usage.playlists_other': '{count} قائمة تشغيل',
  'library.usage.playlists_two': 'قائمتا تشغيل',
  'library.usage.playlists_few': '{count} قوائم تشغيل',
  'library.view_grid': 'عرض شبكي',
  'library.view_list': 'عرض كقائمة',

  // ---- noc ----
  'noc.list_view': 'عرض كقائمة',

  // ---- library ----
  'library.add.src_stock': 'صور وفيديوهات مجانية',
  'library.add.src_stock_desc': 'ابحث في Pexels أو Pixabay وأضف إلى مكتبتك',
  'library.add.src_stock_setup': 'يتطلب مفتاح API من Pexels أو Pixabay',
  'library.add.stock_added': 'تمت الإضافة إلى مكتبتك ({n})',
  'library.add.src_migrate': 'من نظام لافتات آخر',
  'library.add.src_migrate_desc': 'استورد الوسائط وقوائم التشغيل والجداول والشاشات من Xibo وYodeck وScreenCloud وغيرها',
  'library.playlist.label_screens_one': '{name} (شاشة واحدة)',
  'library.playlist.label_screens_other': '{name} ({n} شاشة)',
  'library.playlist.label_screens_two': '{name} (شاشتان)',
  'library.playlist.label_screens_few': '{name} ({n} شاشات)',
  'library.playlist.shared_note_one': 'تُعرض هذه القائمة على شاشة واحدة، وتظهر عليها إضافاتك بعد نشر القائمة.',
  'library.playlist.shared_note_other': 'تُعرض هذه القائمة على {n} شاشة، وتظهر عليها كلها إضافاتك بعد نشر القائمة.',
  'library.playlist.shared_note_two': 'تُعرض هذه القائمة على شاشتين، وتظهر عليهما إضافاتك بعد نشر القائمة.',
  'library.playlist.shared_note_few': 'تُعرض هذه القائمة على {n} شاشات، وتظهر عليها كلها إضافاتك بعد نشر القائمة.',
  'library.codec.badge': 'محوّل للشاشات',
  'library.codec.hint': 'يستخدم هذا الفيديو {codec}، ولا تستطيع الشاشات عرضه كما هو. يُنشئ ScreenTinker نسخة H.264 تعرضها الشاشات بدلًا منه (تظهر جاهزيتها في تفاصيل الفيديو). إذا كانت نسخ الفيديو متوقفة على هذا الخادم، فصدّر الفيديو بصيغة MP4 ‏(H.264) وارفعه.',
  'library.tag.rename_label': 'إعادة تسمية وسم في كل مكان',
  'library.tag.rename_help': 'يغيّر اسم الوسم على كل عنصر في مساحة العمل هذه، وفي القوائم الذكية التي تختار بحسبه، فتواصل عرض العناصر نفسها.',
  'library.tag.rename_from': 'الوسم المراد تغييره',
  'library.tag.rename_to': 'الاسم الجديد',
  'library.tag.rename_missing': 'اختر وسمًا واكتب اسمه الجديد.',
  'library.tag.renamed': 'تم تغيير ‎#{from} إلى ‎#{to} (العناصر: {n}).',
  'library.tag.renamed_smart': 'تم تغيير ‎#{from} إلى ‎#{to} (العناصر: {n}). تتبع هذه القوائم الذكية الاسم الجديد: {names}.',
  'library.tag.smart_title': 'قائمة ذكية تستخدم هذا الوسم',
  'library.tag.smart_lead': 'تختار هذه القوائم الذكية محتواها بحسب هذا الوسم. إزالته تُخرج هذه العناصر منها ومن شاشاتها فورًا:',
  'library.tag.smart_row': '{name} ({tags})',
  'library.tag.smart_hint': 'إذا أردت تغيير اسم الوسم فقط، فاستخدم "إعادة تسمية وسم في كل مكان"، وستتبعه القوائم الذكية.',
  'library.tag.smart_remove': 'إزالته رغم ذلك',

  // ---- schedule ----
  'schedule.overnight_no_drag': 'يمتد هذا الموعد إلى ما بعد منتصف الليل. افتحه لتغيير أوقاته.',
  'schedule.overnight_note': 'يمتد إلى ما بعد منتصف الليل، لذا يظهر في جزأين.',
  'schedule.ctx_new': 'موعد جديد هنا…',
  'schedule.ctx_edit': 'تعديل…',
  'schedule.confirm_series': 'هذا الموعد متكرر، وتغييره هنا يغيّر كل تكراراته. هل تريد المتابعة؟',
  'schedule.confirm_never_published': "لم يتم نشر \"{name}\" من قبل، لذلك لن يكون لدى الشاشة ما تعرضه أثناء هذا الجدول. هل تريد الحفظ على أي حال؟",
  'schedule.confirm_delete': 'هل تريد حذف هذا الموعد؟',
  'schedule.toast.deleted': 'تم حذف الموعد',
  'schedule.drag_hint': 'اسحب على وقت لإضافة موعد، أو انقر بالزر الأيمن لمزيد من الخيارات.',
  'schedule.title': 'الجدول',
  'schedule.lib.col_name': 'الجدول',

  // ---- itemsched ----
  'itemsched.title': 'الجدول',

  // ---- review ----
  'review.field.schedules': 'الجدول',

  // ---- schedule ----
  'schedule.subtitle': 'تقويم مواعيد عرض المحتوى',
  'schedule.prev_week': '‹ السابق',

  // ---- player_debug ----
  'player_debug.prev': '‹ السابق',

  // ---- schedule ----
  'schedule.next_week': 'التالي ›',

  // ---- player_debug ----
  'player_debug.next': 'التالي ›',

  // ---- schedule ----
  'schedule.add_schedule': 'إضافة موعد',
  'schedule.edit_schedule': 'تعديل الموعد',
  'schedule.apply_to': 'تطبيق على',

  // ---- lanfence ----
  'lanfence.scopes': 'تطبيق على',

  // ---- schedule ----
  'schedule.target_device': 'جهاز',

  // ---- report ----
  'report.device': 'جهاز',
  'report.col.device': 'جهاز',

  // ---- schedule ----
  'schedule.target_group': 'مجموعة',

  // ---- slides ----
  'slides.edit.group': 'مجموعة',

  // ---- member_groups ----
  'member_groups.col.group': 'مجموعة',

  // ---- energy ----
  'energy.col.group': 'مجموعة',

  // ---- os_updates ----
  'os_updates.col.group': 'مجموعة',

  // ---- corp ----
  'corp.kind.group': 'مجموعة',

  // ---- audience ----
  'audience.kind_group': 'مجموعة',

  // ---- schedule ----
  'schedule.target_wall': 'جدار فيديو',

  // ---- corp ----
  'corp.kind.wall': 'جدار فيديو',

  // ---- schedule ----
  'schedule.panel_of_wall': 'جزء من {wall}، حدد الموعد للجدار نفسه',
  'schedule.calendars_walls': 'جدران الفيديو',
  'schedule.wall_panels_count_one': 'شاشة واحدة',
  'schedule.wall_panels_count_other': '{n} شاشة',
  'schedule.wall_panels_count_two': 'شاشتان',
  'schedule.wall_panels_count_few': '{n} شاشات',
  'schedule.no_groups_msg': 'لا توجد مجموعات بعد. أنشئها من صفحة الشاشات.',
  'schedule.zone_note': 'ملاحظة: مواعيد المناطق مرتبطة بالتخطيط. تأكد من أن كل أجهزة المجموعة تستخدم التخطيط نفسه.',
  'schedule.playlist_override': 'قائمة تشغيل بديلة',
  'schedule.no_playlist_override': '(بلا قائمة بديلة)',
  'schedule.draft_suffix': '(مسودة)',
  'schedule.layout_override': 'تخطيط بديل',
  'schedule.no_layout_override': '(بلا تخطيط بديل)',
  'schedule.content_hint': '(عنصر واحد، اختياري)',
  'schedule.content_none': '(بلا)',

  // ---- templates ----
  'templates.ds_none': '(بلا)',

  // ---- schedule ----
  'schedule.pick_all_screens': 'كل الشاشات',
  'schedule.all_screens': 'كل الشاشات',

  // ---- alerts ----
  'alerts.scope_all': 'كل الشاشات',

  // ---- capf ----
  'capf.scope_all': 'كل الشاشات',

  // ---- schedule ----
  'schedule.pick_ungrouped': 'بلا مجموعة',
  'schedule.pick_search_screens': 'البحث عن شاشات أو مجموعات…',
  'schedule.pick_search_playlists': 'البحث عن قوائم تشغيل أو مجلدات…',
  'schedule.pick_search_content': 'البحث عن ملفات أو مجلدات…',
  'schedule.title_label': 'العنوان (اختياري)',
  'schedule.title_placeholder': 'مثال: قائمة الصباح',
  'schedule.tz_device': 'الأوقات بتوقيت {zone}، وهو توقيت الشاشة وليس توقيتك {local}.',
  'schedule.tz_same': 'الأوقات بتوقيت {zone}.',
  'schedule.tz_unknown': 'تُحسب الأوقات بتوقيت الشاشة نفسها بعد أن تُبلغ عنه.',
  'schedule.start_time': 'وقت البدء',
  'schedule.end_time': 'وقت الانتهاء',
  'schedule.repeat': 'التكرار',
  'schedule.repeat_none': 'بلا تكرار',
  'schedule.repeat_daily': 'يوميًا',
  'schedule.repeat_weekdays': 'أيام العمل',
  'schedule.repeat_weekends': 'عطلة نهاية الأسبوع',
  'schedule.repeat_weekly': 'أسبوعيًا',
  'schedule.repeat_custom': 'أيام محددة…',
  'schedule.repeat_days': 'أيام التكرار',
  'schedule.repeat_until': 'التكرار حتى',
  'schedule.repeat_until_hint': 'اتركه فارغًا للتكرار بلا نهاية.',
  'schedule.day_mo': 'الاثنين',
  'schedule.day.mon': 'الاثنين',

  // ---- power ----
  'power.day.mon': 'الاثنين',

  // ---- schedule ----
  'schedule.day_tu': 'الثلاثاء',
  'schedule.day.tue': 'الثلاثاء',

  // ---- power ----
  'power.day.tue': 'الثلاثاء',

  // ---- schedule ----
  'schedule.day_we': 'الأربعاء',
  'schedule.day.wed': 'الأربعاء',

  // ---- power ----
  'power.day.wed': 'الأربعاء',

  // ---- schedule ----
  'schedule.day_th': 'الخميس',
  'schedule.day.thu': 'الخميس',

  // ---- power ----
  'power.day.thu': 'الخميس',

  // ---- schedule ----
  'schedule.day_fr': 'الجمعة',
  'schedule.day.fri': 'الجمعة',

  // ---- power ----
  'power.day.fri': 'الجمعة',

  // ---- schedule ----
  'schedule.day_sa': 'السبت',
  'schedule.day.sat': 'السبت',

  // ---- power ----
  'power.day.sat': 'السبت',

  // ---- schedule ----
  'schedule.day_su': 'الأحد',
  'schedule.day.sun': 'الأحد',

  // ---- power ----
  'power.day.sun': 'الأحد',

  // ---- schedule ----
  'schedule.priority': 'الأولوية',

  // ---- trigger ----
  'trigger.priority': 'الأولوية',

  // ---- schedule ----
  'schedule.color': 'اللون',

  // ---- widget ----
  'widget.field.color': 'اللون',

  // ---- designer ----
  'designer.prop.color': 'اللون',

  // ---- schedule ----
  'schedule.scheduled_label': 'مُجدول',

  // ---- admin ----
  'admin.promo.status_scheduled': 'مُجدول',

  // ---- schedule ----
  'schedule.tooltip_group_prefix': 'المجموعة: ',
  'schedule.tooltip_priority': 'الأولوية: {n}',
  'schedule.view_day': 'يوم',

  // ---- forecast ----
  'forecast.range.day': 'يوم',

  // ---- schedule ----
  'schedule.view_workweek': 'أسبوع العمل',
  'schedule.view_week': 'أسبوع',
  'schedule.view_month': 'شهر',
  'schedule.new': 'موعد جديد',
  'schedule.compose_title': 'موعد جديد',
  'schedule.rail_toggle': 'إظهار قائمة التقاويم أو إخفاؤها',
  'schedule.jump_to_date': 'الانتقال إلى تاريخ',
  'schedule.calendars': 'التقاويم',

  // ---- calendar ----
  'calendar.widget.calendars': 'التقاويم',

  // ---- schedule ----
  'schedule.calendars_groups': 'المجموعات',

  // ---- creq ----
  'creq.form.target_groups': 'المجموعات',

  // ---- config_copy ----
  'config_copy.class.groups': 'المجموعات',
  'config_copy.field.rows.groups': 'المجموعات',

  // ---- trigger ----
  'trigger.groups': 'المجموعات',

  // ---- os_updates ----
  'os_updates.groups.title': 'المجموعات',

  // ---- sitecache ----
  'sitecache.assign_groups': 'المجموعات',

  // ---- schedule ----
  'schedule.search_calendars': 'البحث عن شاشة أو مجموعة',
  'schedule.no_calendars': 'لا توجد نتائج مطابقة.',
  'schedule.all_day': 'طوال اليوم',

  // ---- power ----
  'power.all_day': 'طوال اليوم',

  // ---- schedule ----
  'schedule.more_count': '+{n} أخرى',
  'schedule.day_flyout_title': 'مواعيد {date}',
  'schedule.day_flyout_empty': 'لا توجد مواعيد.',
  'schedule.peek_open_day': 'فتح اليوم',
  'schedule.peek_items': 'عناصر قائمة التشغيل',
  'schedule.peek_item_always': 'دائمًا',
  'schedule.peek_open_playlist': 'فتح قائمة التشغيل',

  // ---- templates ----
  'templates.open_playlist': 'فتح قائمة التشغيل',

  // ---- schedule ----
  'schedule.compose_more': 'تفاصيل أكثر',
  'schedule.compose_save': 'حفظ',

  // ---- canva ----
  'canva.save': 'حفظ',

  // ---- rooms ----
  'rooms.save': 'حفظ',

  // ---- wifi ----
  'wifi.save': 'حفظ',

  // ---- scim ----
  'scim.save': 'حفظ',

  // ---- platform ----
  'platform.tvsafe.save': 'حفظ',

  // ---- audience ----
  'audience.save': 'حفظ',

  // ---- bi ----
  'bi.save': 'حفظ',

  // ---- exp ----
  'exp.f.save_draft': 'حفظ',

  // ---- led ----
  'led.save': 'حفظ',

  // ---- schedule ----
  'schedule.compose_target': 'الشاشة أو المجموعة',
  'schedule.compose_date': 'في {date}',
  'schedule.series_prompt_title': 'تغيير موعد متكرر',
  'schedule.series_prompt_body': 'هذا الموعد متكرر. هل تريد تطبيق التغيير على هذه المرة فقط أم على السلسلة كلها؟',
  'schedule.series_this': 'هذه المرة فقط',
  'schedule.series_all': 'السلسلة كلها',
  'schedule.repeat_monthly': 'شهريًا في التاريخ نفسه',
  'schedule.repeat_summary_none': 'لا يتكرر.',
  'schedule.repeat_summary_daily': 'كل يوم',

  // ---- itemsched ----
  'itemsched.every_day': 'كل يوم',

  // ---- energy ----
  'energy.whatif.every_day': 'كل يوم',

  // ---- schedule ----
  'schedule.repeat_summary_weekly': 'كل {days}',
  'schedule.repeat_summary_monthly': 'شهريًا في اليوم {d}',
  'schedule.repeat_summary_time': 'من {start} إلى {end}',
  'schedule.repeat_summary_until': 'حتى {date}',
  'schedule.recurring_no_day_move': 'يتبع الموعد المتكرر قاعدة تكراره، فلا يمكن سحبه إلى يوم آخر. عدّل التكرار بدلًا من ذلك.',
  'schedule.toast.occurrence_saved': 'تم الحفظ لهذه المرة فقط.',
  'schedule.keyboard_hint': 'T اليوم · ← → تنقّل · N جديد · Esc إغلاق',
  'schedule.hidden_calendars_hint': 'بعض التقاويم مخفية. حددها في القائمة لإظهار مواعيدها.',
  'schedule.hour_12am': '12 ص',
  'schedule.hour_am': 'ص',
  'schedule.hour_12pm': '12 م',
  'schedule.hour_pm': 'م',
  'schedule.toast.no_groups': 'لا توجد مجموعات. أنشئ مجموعة أولًا.',
  'schedule.toast.target_required': 'اختر شاشة أو مجموعة قبل الحفظ.',
  'schedule.toast.nothing_to_show': 'اختر قائمة تشغيل أو تخطيطًا أو عنصرًا ليعرضه هذا الموعد.',
  'schedule.toast.saved': 'تم حفظ الموعد',

  // ---- power ----
  'power.saved': 'تم حفظ الجدول',

  // ---- schedule ----
  'schedule.lib.view_list': 'قائمة',
  'schedule.lib.all': 'كل المواعيد',
  'schedule.lib.view_active': 'النشطة الآن',
  'schedule.lib.view_upcoming': 'القادمة',
  'schedule.lib.status_upcoming': 'القادمة',
  'schedule.lib.views_note': 'المضافة حديثًا: آخر {days} من الأيام. النشطة: الجارية الآن، أو المتكررة التي لم تنتهِ بعد (حسب التاريخ بتوقيتك).',
  'schedule.lib.search_label': 'البحث في المواعيد',
  'schedule.lib.search_placeholder': 'البحث بالاسم أو الشاشة أو قائمة التشغيل',
  'schedule.lib.when_all': 'أي وقت',
  'schedule.lib.status_active': 'نشط',

  // ---- enroll ----
  'enroll.state_active': 'نشط',

  // ---- schedule ----
  'schedule.lib.filter_enabled': 'التفعيل',
  'schedule.lib.enabled_on': 'مفعّل',

  // ---- settings ----
  'settings.2fa_status_on': 'مفعّل',

  // ---- templates ----
  'templates.enabled': 'مفعّل',

  // ---- review ----
  'review.field.enabled': 'التفعيل',

  // ---- trigger ----
  'trigger.enabled': 'مفعّل',

  // ---- auto ----
  'auto.f.enabled': 'مفعّل',

  // ---- schedule ----
  'schedule.lib.enabled_all': 'مفعّل أو معطّل',
  'schedule.lib.filter_target': 'الوجهة',
  'schedule.lib.target_all': 'كل الوجهات',
  'schedule.lib.filter_repeat': 'التكرار',
  'schedule.lib.repeat_yes': 'متكررة',
  'schedule.lib.repeat_all': 'متكرر أو لا',
  'schedule.lib.sort_start_asc': 'البدء: الأقرب أولًا',
  'schedule.lib.sort_start_desc': 'البدء: الأبعد أولًا',
  'schedule.lib.sort_end_asc': 'الانتهاء: الأقرب أولًا',
  'schedule.lib.sort_end_desc': 'الانتهاء: الأبعد أولًا',
  'schedule.lib.sort_priority': 'الأعلى أولوية',
  'schedule.lib.col_select': 'تحديد',
  'schedule.lib.empty': 'لا توجد مواعيد بعد',
  'schedule.lib.empty_hint': 'استخدم "موعد جديد"، أو انتقل إلى التقويم واسحب على يوم.',
  'schedule.panel_paused': 'متوقف: هذه الشاشة جزء من جدار الفيديو "{wall}" الذي يتبع مواعيد الجدار.',
  'schedule.panel_paused_edit': 'انضمت هذه الشاشة إلى جدار الفيديو "{wall}"، لذا لا يعمل هذا الموعد. اختر "جدار فيديو" أعلاه لنقله إلى الجدار، أو احذفه.',
  'schedule.move_to_wall': 'نقل إلى الجدار',
  'schedule.toast.moved_to_wall': 'تم النقل إلى جدار الفيديو "{wall}"',
  'schedule.date_on': 'التاريخ',

  // ---- slides ----
  'slides.kind.date': 'التاريخ',

  // ---- designer ----
  'designer.el.date': 'التاريخ',

  // ---- smart ----
  'smart.field.date': 'التاريخ',

  // ---- a11y ----
  'a11y.part.date': 'التاريخ',

  // ---- schedule ----
  'schedule.date_starting': 'يبدأ في',
  'schedule.color_auto': 'استخدام لون الشاشة',

  // ---- itemsched ----
  'itemsched.hint': 'العناصر التي لا موعد لها تُعرض دائمًا. أضف فترات لتحديد وقت ظهور هذا العنصر، وتُحسب بالتوقيت المحلي لكل شاشة.',
  'itemsched.none': 'بلا موعد، يُعرض هذا العنصر دائمًا.',
  'itemsched.block': 'الفترة {n}',
  'itemsched.remove_block': 'إزالة الفترة',
  'itemsched.end_of_day': 'نهاية اليوم',
  'itemsched.starts': 'البداية',

  // ---- admin ----
  'admin.promo.starts': 'البداية',

  // ---- itemsched ----
  'itemsched.ends': 'النهاية',

  // ---- corp ----
  'corp.em.mode': 'النهاية',

  // ---- itemsched ----
  'itemsched.dates_hint': '(التواريخ اختيارية، ويشمل العرض يومي البداية والنهاية)',
  'itemsched.add_block': '+ إضافة فترة',
  'itemsched.cancel': 'إلغاء',

  // ---- settings ----
  'settings.2fa_cancel': 'إلغاء',

  // ---- members ----
  'members.modal.cancel': 'إلغاء',

  // ---- wifi ----
  'wifi.cancel': 'إلغاء',

  // ---- sso ----
  'sso.cancel': 'إلغاء',

  // ---- ai ----
  'ai.job.cancel': 'إلغاء',

  // ---- imp ----
  'imp.cancel': 'إلغاء',

  // ---- migrate ----
  'migrate.cancel': 'إلغاء',

  // ---- itemsched ----
  'itemsched.save': 'حفظ الموعد',

  // ---- power ----
  'power.save': 'حفظ الجدول',

  // ---- itemsched ----
  'itemsched.publish_note': 'يُحفظ هنا كمسودة. تواصل الأجهزة عرض النسخة المنشورة حتى تنشر قائمة التشغيل.',
  'itemsched.toast.saved': 'تم حفظ الموعد. انشر قائمة التشغيل ليصل إلى الأجهزة',
  'itemsched.toast.cleared': 'تم مسح الموعد. انشر التغييرات لتحديث الأجهزة',
  'itemsched.mon_fri': 'الاثنين-الجمعة',
  'itemsched.sat_sun': 'السبت-الأحد',
  'itemsched.dow_short': 'الأحد,الاثنين,الثلاثاء,الأربعاء,الخميس,الجمعة,السبت',
  'itemsched.err.days': 'يجب أن تتضمن كل فترة يومًا واحدًا على الأقل',
  'itemsched.err.start': 'يجب أن يكون وقت البداية بصيغة HH:MM',
  'itemsched.err.end': 'يجب أن يكون وقت النهاية بصيغة HH:MM (أو نهاية اليوم)',
  'itemsched.err.same': 'يجب أن يختلف وقت البداية عن وقت النهاية (الفترة التي مدتها صفر لا تُعرض أبدًا)',
  'itemsched.err.start_date': 'يجب أن يكون تاريخ البداية بصيغة YYYY-MM-DD',
  'itemsched.err.end_date': 'يجب أن يكون تاريخ النهاية بصيغة YYYY-MM-DD',

  // ---- layout ----
  'layout.title': 'التخطيطات',

  // ---- imp ----
  'imp.cat.layouts': 'التخطيطات',

  // ---- layout ----
  'layout.subtitle': 'تخطيطات الشاشة وقوالبها',
  'layout.new_layout': 'تخطيط جديد',
  'layout.templates': 'القوالب',

  // ---- templates ----
  'templates.title': 'القوالب',

  // ---- layout ----
  'layout.my_layouts': 'تخطيطاتي',
  'layout.empty_custom': 'لا توجد تخطيطات خاصة بك بعد',
  'layout.prompt_name': 'اسم التخطيط:',
  'layout.default_zone_name': 'الرئيسية',
  'layout.template_label': 'قالب',

  // ---- widget ----
  'widget.lib.type_template': 'قالب',

  // ---- templates ----
  'templates.widget_type_label': 'قالب',

  // ---- layout ----
  'layout.use_template': 'استخدام القالب',
  'layout.zone_count_one': 'منطقة واحدة',
  'layout.zone_count_other': '{n} منطقة',
  'layout.zone_count_two': 'منطقتان',
  'layout.zone_count_few': '{n} مناطق',
  'layout.confirm_delete': 'هل تريد حذف التخطيط "{name}"؟ لا يمكن التراجع عن هذا.',
  'layout.toast.deleted': 'تم حذف التخطيط',
  'layout.toast.delete_failed': 'تعذّر حذف التخطيط',
  'layout.toast.saved': 'تم حفظ التخطيط',

  // ---- wall ----
  'wall.toast.layout_saved': 'تم حفظ التخطيط',

  // ---- layout ----
  'layout.not_found': 'التخطيط غير موجود',
  'layout.back': 'العودة إلى التخطيطات',
  'layout.add_zone': 'إضافة منطقة',
  'layout.zones': 'المناطق',

  // ---- zones ----
  'zones.override.title': 'المناطق',
  'zones.override.group_btn': 'المناطق',

  // ---- wall ----
  'wall.zones': 'المناطق',

  // ---- campaign ----
  'campaign.edit_zones': 'المناطق',

  // ---- layout ----
  'layout.properties': 'الخصائص',

  // ---- designer ----
  'designer.properties': 'الخصائص',

  // ---- layout ----
  'layout.delete_zone': 'حذف المنطقة',
  'layout.zone_n': 'المنطقة {n}',
  'layout.rename': 'اسم التخطيط، انقر لإعادة التسمية',
  'layout.prop.x': 'X ‏(%)',
  'layout.prop.y': 'Y ‏(%)',
  'layout.prop.width': 'العرض (%)',
  'layout.prop.height': 'الارتفاع (%)',
  'layout.size': 'مساحة الرسم',
  'layout.back_to_wall': 'العودة إلى الجدار {wall}',
  'layout.size_tip': 'الشكل الذي تُرسم عليه المناطق: دقة شاشة، أو حجم المشغّل في جدار فيديو',
  'layout.prop.z': 'الطبقة',
  'layout.z_hint': 'عند تداخل المناطق تظهر الطبقات الأعلى فوق غيرها.',
  'layout.fit_contain': 'احتواء (الصورة كاملة، وقد تظهر حواف فارغة)',
  'layout.fit_cover': 'ملء (يملأ المنطقة، وقد يقتص الحواف)',
  'layout.fit_fill': 'تمديد (يملأ المنطقة، وقد يشوّه الأبعاد)',
  'layout.fit_hint': 'طريقة ملاءمة الفيديو والصور للمنطقة. "احتواء" يعرض الصورة كاملة دون اقتصاص.',
  'layout.wall_panel_fallback': 'شاشة',

  // ---- wall ----
  'wall.screen': 'شاشة',

  // ---- report ----
  'report.uptime.col.screen': 'شاشة',

  // ---- energy ----
  'energy.col.screen': 'شاشة',

  // ---- os_updates ----
  'os_updates.col.screen': 'شاشة',

  // ---- platform ----
  'platform.att.col_screen': 'شاشة',
  'platform.traffic.col_screen': 'شاشة',

  // ---- servers ----
  'servers.col.screen': 'شاشة',

  // ---- corp ----
  'corp.kind.device': 'شاشة',
  'corp.em.col_screen': 'شاشة',

  // ---- forecast ----
  'forecast.group.screen': 'شاشة',

  // ---- imp ----
  'imp.screens.col.name': 'شاشة',

  // ---- noc ----
  'noc.col.screen': 'شاشة',

  // ---- layout ----
  'layout.next_step': 'الخطوة التالية: ضع "{name}" على شاشة. افتح الشاشة، واختر هذا التخطيط من "تخطيط الشاشة" في علامة تبويب قائمة التشغيل، ثم أضف محتوى إلى كل منطقة.',
  'layout.use_on_screen': 'استخدام على شاشة',
  'layout.pick_screen': 'افتح الشاشة التي ستستخدم هذا التخطيط:',
  'layout.no_screens': 'لا توجد شاشات بعد. أضف واحدة من صفحة الشاشات أولًا.',

  // ---- layoutpl ----
  'layoutpl.screen_own': 'تخطيط كل شاشة',
  'layoutpl.template_name': '[قالب] {name}',
  'layoutpl.hint_set': 'تستخدم كل شاشة تعرض هذه القائمة هذا التخطيط، ما لم يحدد جدول أو المقر الرئيسي تخطيطًا آخر.',
  'layoutpl.hint_unset': 'اختر تخطيطًا لعرض هذه القائمة في مناطق على كل الشاشات، دون ضبط كل شاشة على حدة.',
  'layoutpl.toast_changed': 'تم تغيير التخطيط. انشر التغييرات لتصل إلى الشاشات.',
  'layoutpl.toast_zone': 'تم تغيير المنطقة. انشر التغييرات لتصل إلى الشاشات.',
  'layoutpl.map_title': 'نقل العناصر إلى "{name}"',
  'layoutpl.map_intro': 'بعض العناصر في مناطق من تخطيط آخر. اختر وجهة كل مجموعة، ولن يُنقل شيء حتى تؤكد.',
  'layoutpl.map_target_for': 'المنطقة الجديدة لعناصر {name}',
  'layoutpl.map_confirm': 'تغيير التخطيط',
  'layoutpl.main_suffix': '(الرئيسية)',
  'layoutpl.items_n_one': 'عنصر واحد',
  'layoutpl.items_n_other': '{n} عنصر',
  'layoutpl.items_n_two': 'عنصران',
  'layoutpl.items_n_few': '{n} عناصر',
  'layoutpl.items_n_many': '{n} عنصرًا',
  'layoutpl.unzoned_note_one': 'عنصر واحد بلا منطقة، ويُعرض في المنطقة الرئيسية.',
  'layoutpl.unzoned_note_other': '{n} عنصر بلا منطقة، وتُعرض في المنطقة الرئيسية.',
  'layoutpl.unzoned_note_two': 'عنصران بلا منطقة، ويُعرضان في المنطقة الرئيسية.',
  'layoutpl.unzoned_note_few': '{n} عناصر بلا منطقة، وتُعرض في المنطقة الرئيسية.',
  'layoutpl.unzoned_note_many': '{n} عنصرًا بلا منطقة، وتُعرض في المنطقة الرئيسية.',
  'layoutpl.zone_main_auto': 'المنطقة الرئيسية ({name})',
  'layoutpl.zone_other_layout': 'منطقة من تخطيط آخر',
  'layoutpl.device_from_playlist': 'على الشاشة الآن: "{name}"، وقد حددته قائمة تشغيل هذه الشاشة. يُطبَّق التخطيط المحدد هنا عندما لا يكون للقائمة تخطيط.',
  'layoutpl.device_from_schedule': 'على الشاشة الآن: "{name}"، وقد حدده موعد جارٍ في الجدول.',
  'layoutpl.device_from_mandate': 'على الشاشة الآن: "{name}"، وقد حدده المقر الرئيسي.',
  'layoutpl.main_zone': 'المنطقة الرئيسية',
  'layoutpl.main_zone_hint': 'تُعرض هنا العناصر التي لا منطقة لها. إذا لم تُحدد منطقة رئيسية فتُستخدم أكبر منطقة.',
  'layoutpl.default_zone': 'المنطقة الافتراضية',
  'layoutpl.default_zone_layout_main': 'المنطقة الرئيسية للتخطيط ({name})',
  'layoutpl.default_zone_hint': 'تذهب إلى هنا العناصر الجديدة المضافة دون منطقة (من تطبيق Manager أو API أو إنشاء لافتة وغيرها). تبقى العناصر الموجودة في القائمة مكانها.',
  'layoutpl.toast_default_zone': 'تم حفظ المنطقة الافتراضية، وستذهب إليها العناصر الجديدة المضافة دون منطقة.',

  // ---- layoutvar ----
  'layoutvar.group': 'نسخة التخطيط',
  'layoutvar.landscape': 'أفقي',

  // ---- templates ----
  'templates.filter_orientation_landscape': 'أفقي',

  // ---- stock ----
  'stock.orientation_landscape': 'أفقي',

  // ---- rooms ----
  'rooms.layout_landscape': 'أفقي',

  // ---- signs ----
  'signs.landscape': 'أفقي',

  // ---- layoutvar ----
  'layoutvar.portrait': 'عمودي',

  // ---- templates ----
  'templates.filter_orientation_portrait': 'عمودي',

  // ---- stock ----
  'stock.orientation_portrait': 'عمودي',

  // ---- rooms ----
  'rooms.layout_portrait': 'عمودي',

  // ---- signs ----
  'signs.portrait': 'عمودي',

  // ---- layoutvar ----
  'layoutvar.square': '4:3',
  'layoutvar.create_portrait': 'إنشاء نسخة عمودية',
  'layoutvar.create_square': 'إنشاء نسخة 4:3',
  'layoutvar.create_failed': 'تعذّر إنشاء النسخة.',
  'layoutvar.created': 'أُنشئت النسخة من المناطق الأفقية. عدّلها ثم احفظ.',
  'layoutvar.remove': 'إزالة هذه النسخة',
  'layoutvar.remove_confirm': 'هل تريد إزالة هذه النسخة؟ ستعود الشاشات بهذا الشكل إلى المناطق الأفقية بعد الحفظ.',
  'layoutvar.hint_default': 'تستخدم الشاشات العمودية وشاشات 4:3 نسختها الخاصة إن وُجدت، وإلا فهذه المناطق.',
  'layoutvar.hint_missing': 'لا توجد نسخة لهذا الشكل بعد، فتستخدم هذه الشاشات المناطق الأفقية.',
  'layoutvar.hint_editing': 'المناطق نفسها مرتبة لهذا الشكل. يبقى المحتوى في منطقته في كل النسخ.',

  // ---- zones ----
  'zones.override.hint_device': 'اعرض قائمة تشغيل مختلفة في إحدى مناطق هذه الشاشة، وتبقى المناطق الأخرى على القائمة المشتركة.',
  'zones.override.hint_group': 'اعرض قائمة تشغيل مختلفة في إحدى المناطق على كل شاشات هذه المجموعة. اختيار الشاشة نفسها له الأولوية.',
  'zones.override.shared': 'القائمة المشتركة',
  'zones.override.from_group': 'من المجموعة {group}: {playlist}',
  'zones.override.select_label': 'قائمة تشغيل المنطقة {zone}',
  'zones.override.unknown_playlist': '(قائمة تشغيل غير موجودة هنا)',
  'zones.override.cleared': 'عادت المنطقة إلى القائمة المشتركة',
  'zones.override.group_title': 'مناطق {name}',
  'zones.override.group_pick_layout': 'اختر تخطيطًا',

  // ---- campaign ----
  'campaign.pick_layout': 'اختر تخطيطًا',

  // ---- wall ----
  'wall.rename': 'إعادة تسمية الجدار',
  'wall.remove_from_wall': 'إزالة من الجدار',
  'wall.set_playlist': 'تعيين قائمة التشغيل',
  'wall.toast.playlist_updated': 'تم تحديث قائمة التشغيل',
  'wall.cmd_placeholder': 'إرسال إلى كل الشاشات…',
  'wall.cmd_confirm': 'هل تريد تنفيذ "{cmd}" على كل شاشات "{wall}" ({n})؟',
  'wall.toast.cmd_sent': '{cmd}: أُرسل إلى {sent} من {total}.',
  'wall.toast.cmd_offline': 'غير متصلة: {n}.',
  'wall.toast.cmd_unsupported': 'لا تدعم هذا: {n}.',
  'wall.toast.cmd_refused': 'رفضت (المقر الرئيسي): {n}.',
  'wall.live_help': 'ما يعرضه الجدار، شاشة بشاشة، وكل واحدة في مكانها.',
  'wall.live_empty': 'لا توجد شاشات في هذا الجدار بعد. أضف شاشات في التخطيط أدناه لتظهر هنا.',
  'wall.live_auto': 'تحديث كل 5 ث',
  'wall.zones_help': 'أعطِ الجدار تخطيطًا لتضع المحتوى في أي مكان منه: يمكن للمنطقة أن تشغل شاشة واحدة أو تمتد عبر عدة شاشات أو تغطي الجدار كله. تعرض كل منطقة عناصرها على ساعة مشتركة، فتبقى الشاشات متزامنة ويمكنها التناوب. أضف فاصلًا لتنتظر منطقة بينما تعرض أخرى.',
  'wall.no_layout': 'بلا مناطق، تملأ قائمة التشغيل الجدار',
  'wall.layout_template': 'قالب',
  'wall.set_layout': 'ضبط المناطق',
  'wall.layout_per_screen': 'منطقة لكل شاشة',
  'wall.layout_per_screen_tip': 'إنشاء تخطيط فيه منطقة فوق كل شاشة، واستخدامه على هذا الجدار',
  'wall.layout_per_screen_name': '{wall}: منطقة لكل شاشة',
  'wall.edit_zones': 'تعديل المناطق',
  'wall.zones_unsupported': 'مشغّل هذه الشاشات لا يدعم مناطق الجدار بعد، وستعرض القائمة كلها على امتداد الجدار: {names}. حدّثها أو أخرجها من الجدار.',
  'wall.one_tv': "تلفاز واحد كبير",
  'wall.one_tv_help': "الجدار كله مساحة واحدة: تمتد الشريحة عبر جميع الشاشات، ويمكن للعناصر أن تنتقل من شاشة إلى أخرى. تحافظ كل شاشة بنفسها على الوقت نفسه، لذلك يعمل أي عدد من الشاشات.",
  'wall.one_tv_on': "تشغيل هذا الجدار كتلفاز واحد",
  'wall.one_tv_deck': "عرض شرائح جديد لهذا الجدار",
  'wall.one_tv_unsupported': "تحتاج هذه الشاشات إلى مشغّل أحدث قبل أن يعمل الجدار كتلفاز واحد: {names}",
  'wall.one_tv_waiting': "مشغّل هذه الشاشات لا يدعم ذلك بعد: {names}. إلى أن يتم تحديثها، يعمل الجدار كله كما كان من قبل.",
  'wall.one_tv_saved_on': "يعمل الجدار الآن كتلفاز واحد",
  'wall.one_tv_saved_off': "يعمل الجدار كما كان من قبل",
  'wall.trim': "تأخر الصورة (مللي ثانية)",
  'wall.trim_help': "مقدار تأخر ظهور الصورة على هذا التلفاز عن غيره. يبدأ المشغّل أبكر بالمقدار نفسه للتعويض. احفظ التخطيط لتطبيقه.",
  'wall.zones_need_playlist': 'عيّن قائمة تشغيل أعلاه، ثم وزّع عناصرها على المناطق هنا.',
  'wall.zone_none': '(غير موضوع)',
  'wall.zone_seconds': 'الثواني',
  'wall.zones_draft': 'في قائمة التشغيل تغييرات لا يعرضها الجدار بعد.',
  'wall.zones_uneven': 'تتكرر كل منطقة بحسب مجموع مدد عناصرها. اجعل المجموع متساويًا ليبقى التسلسل متزامنًا بين الشاشات.',
  'wall.zone_loop': 'تتكرر كل {s} ث',
  'wall.zone_add_hold': '+ فاصل',
  'wall.zone_earlier': 'عرضه أبكر في هذه المنطقة',
  'wall.zone_later': 'عرضه لاحقًا في هذه المنطقة',
  'wall.zone_empty': 'لا يوجد شيء في هذه المنطقة بعد.',
  'wall.zone_unplaced': 'خارج المناطق',
  'wall.toast.zones_published': 'تم النشر، والجدار يتحدّث الآن',
  'wall.toast.layout_updated': 'تم تحديث مناطق الجدار',
  'wall.toast.layout_created': 'أُنشئت منطقة لكل شاشة',
  'wall.toast.save_first': 'احفظ تخطيط الجدار أولًا',
  'wall.toast.need_two_screens': 'ضع شاشتين على الأقل تحت المشغّل أولًا',
  'wall.title': 'جدران الفيديو',
  'wall.subtitle': 'اجمع عدة شاشات في شاشة واحدة كبيرة',
  'wall.new_wall': 'جدار فيديو جديد',
  'wall.prompt_name': 'اسم جدار الفيديو:',
  'wall.empty_title': 'لا توجد جدران فيديو بعد',
  'wall.empty_desc': 'أنشئ جدار فيديو لجمع عدة شاشات معًا.',
  'wall.not_found': 'الجدار غير موجود',
  'wall.back': 'العودة إلى جدران الفيديو',
  'wall.delete_wall': 'حذف الجدار',
  'wall.grid_config': 'إعداد الشبكة',
  'wall.columns': 'الأعمدة',

  // ---- widget ----
  'widget.dir.columns': 'الأعمدة',

  // ---- kiosk ----
  'kiosk.columns': 'الأعمدة',

  // ---- menu ----
  'menu.columns': 'الأعمدة',

  // ---- wall ----
  'wall.rows': 'الصفوف',

  // ---- auto ----
  'auto.f.rows': 'الصفوف',

  // ---- wall ----
  'wall.render_note': 'حجم المربع هو حجم العرض {render} (تُبلغ الشاشة عن {panel}، تركيب مدوّر)',
  'wall.h_bezel': 'الحافة الأفقية (px)',
  'wall.v_bezel': 'الحافة العمودية (px)',
  'wall.update': 'تحديث',

  // ---- templates ----
  'templates.update': 'تحديث',

  // ---- wall ----
  'wall.no_content': 'بلا محتوى',
  'wall.set_content': 'تعيين المحتوى',
  'wall.available_displays': 'الشاشات المتاحة',
  'wall.all_assigned': 'كل الأجهزة معيّنة',
  'wall.drop_here': 'أفلت هنا',
  'wall.toast.placed': 'وُضعت {name} في [{col},{row}]',
  'wall.toast.grid_updated': 'تم تحديث الشبكة',
  'wall.toast.deleted': 'تم حذف الجدار',
  'wall.rotation_0': 'عادي (0°)',
  'wall.rotation_90': 'مُدار إلى اليسار (90°)',
  'wall.rotation_180': 'مقلوب (180°)',
  'wall.rotation_270': 'مُدار إلى اليمين (270°)',
  'wall.center': 'توسيط',
  'wall.center_tip': 'إعادة التوسيط وملاءمة المحتوى لمساحة العرض',
  'wall.auto_arrange': 'ترتيب تلقائي',
  'wall.auto_arrange_tip': 'ترتيب الشاشات في شبكة حسب الأعمدة والصفوف والحواف أدناه',
  'wall.fit_player': 'ملاءمة المشغّل للشاشات',
  'wall.player_uncovered_confirm': 'هذه الشاشات ليست بالكامل داخل نافذة المشغّل: {names}. تعرض الشاشة فقط الجزء الذي تقع تحته من المشغّل، ويبقى الباقي أسود. خيار "ملاءمة المشغّل للشاشات" يغطيها كلها. هل تريد الحفظ رغم ذلك؟',
  'wall.save_anyway': 'الحفظ رغم ذلك',
  'wall.fit_player_tip': 'ضبط إطار المشغّل ليحيط بكل الشاشات',
  'wall.save_layout': 'حفظ التخطيط',
  'wall.grid_help': 'يستخدم الترتيب التلقائي الأعمدة والصفوف والحواف (المسافة بين الشاشات بوحدات البكسل). يمكنك السحب بحرية لتغيير الترتيب.',
  'wall.panels': 'الشاشات',
  'wall.available_help': 'اسحب إلى مساحة الرسم للإضافة، واستخدم ✕ على المربع للإزالة.',
  'wall.how_title': 'كيف يعمل',
  'wall.how_audience': 'تمثل مساحة الرسم الجدار <strong>كما يراه الجمهور</strong>. رتّب المستطيلات لتطابق الترتيب الفعلي.',
  'wall.how_rect': 'كل مستطيل شاشة فعلية.',
  'wall.how_player': 'المستطيل الأزرق المتقطع هو نافذة المشغّل، ويُعرض المحتوى داخله.',
  'wall.how_overlap': 'تعرض كل شاشة فقط الجزء الذي يتداخل معها من المشغّل.',
  'wall.how_player_click': 'النقر على شاشة يحددها حتى إن كانت تحت المشغّل. لنقل المشغّل أو تغيير حجمه، اسحب علامة "المشغّل" أو أحد مقابض الزوايا.',
  'wall.player_badge': 'المشغّل',
  'wall.how_mounted': 'شاشة معلّقة على جانبها؟ حددها واضبط <em>طريقة تركيب هذه الشاشة</em>، فيدور المربع ليطابقها ويُدار المحتوى تلقائيًا.',
  'wall.how_drag': 'اسحب الزوايا لتغيير الحجم، واسحب الوسط للنقل.',
  'wall.fine_position': 'ضبط دقيق للموضع',
  'wall.fine_position_help': 'انقر على مربع أو على المشغّل لتحديد موضعه بالبكسل بدقة.',
  'wall.player_rect': 'إطار المشغّل',
  'wall.deselect': 'إلغاء التحديد',
  'wall.mounted': 'طريقة تركيب هذه الشاشة',
  'wall.mounted_help': 'رتّب مساحة الرسم لتطابق الجدار <strong>الفعلي</strong> واضبط هذا لكل شاشة، فيُدار المحتوى تلقائيًا ولا تحتاج الجدران العمودية إلى فيديو مُدار مسبقًا. ما دامت الشاشة ضمن جدار يحل هذا محل إعداد الاتجاه الخاص بها.',
  'wall.nudge_help': 'تحرّك مفاتيح الأسهم بمقدار 1px، ومع <kbd>Shift</kbd> بمقدار 10px. انقر خارج أي مستطيل لإلغاء التحديد.',
  'wall.no_panels': 'لا توجد شاشات في هذا الجدار بعد. اسحب شاشات إلى مساحة الرسم.',
  'wall.panels_down': '{down} من {n} غير متصلة',
  'wall.panels_degraded_one': 'شاشة واحدة متصلة، المتعثرة {degraded}',
  'wall.panels_degraded_other': '{n} شاشة متصلة، المتعثرة {degraded}',
  'wall.panels_degraded_two': 'شاشتان متصلتان، المتعثرة {degraded}',
  'wall.panels_degraded_few': '{n} شاشات متصلة، المتعثرة {degraded}',
  'wall.panels_all_online_one': 'شاشة واحدة، متصلة',
  'wall.panels_all_online_other': '{n} شاشة، كلها متصلة',
  'wall.panels_all_online_two': 'شاشتان، كلتاهما متصلة',
  'wall.panels_all_online_few': '{n} شاشات، كلها متصلة',
  'wall.panel_screenshot_tip': 'طلب لقطة من هذه الشاشة. آمن أثناء عمل الجدار ولا يغيّر المعروض',
  'wall.panel_open': 'فتح',

  // ---- review ----
  'review.filter.open': 'المفتوحة',

  // ---- creq ----
  'creq.form.status_open': 'مفتوح',
  'creq.form.set_open': 'فتح',

  // ---- queue ----
  'queue.dash.open': 'فتح',

  // ---- curbside ----
  'curbside.dash.open': 'فتح',

  // ---- platform ----
  'platform.att.open': 'فتح',

  // ---- corp ----
  'corp.open': 'فتح',

  // ---- a11y ----
  'a11y.act.open': 'فتح',

  // ---- imp ----
  'imp.open': 'فتح',

  // ---- orgov ----
  'orgov.open': 'فتح',

  // ---- wall ----
  'wall.panel_open_tip': 'معلومات الجهاز وسجل الحوادث والتحكم عن بُعد',
  'wall.panels_help': 'فتح شاشة لا يخرجها من الجدار. إرسال محتوى مختلف إلى شاشة واحدة يفقد الجدار تزامنه، لذا استخدم قائمة تشغيل الجدار أعلاه.',
  'wall.toast.screenshot_requested': 'طُلبت لقطة الشاشة، وستظهر في صفحة الجهاز',
  'wall.prompt_rename': 'اسم الجدار:',
  'wall.live_offline': 'غير متصلة',

  // ---- alerts ----
  'alerts.ev.device_offline': 'انقطاع الاتصال',

  // ---- noc ----
  'noc.status_offline': 'غير متصلة',

  // ---- wall ----
  'wall.delete_confirm': 'هل تريد حذف الجدار "{name}"؟ ستعود كل شاشاته بلا مجموعة.',
  'wall.add_to_wall': 'إضافة إلى الجدار',
  'wall.add_to_wall_tip': 'وضع هذه الشاشة في أول مكان فارغ على الجدار',

  // ---- widget ----
  'widget.subtitle': 'أضف محتوى متجددًا إلى تخطيطاتك',
  'widget.new_widget': 'أداة جديدة',
  'widget.configure': 'إعداد الأداة',
  'widget.webpage_blocked_note': 'إذا ظهرت هذه المساحة فارغة، فالموقع يمنع تضمينه ولن يظهر على الجهاز أيضًا. جرّب صفحة تسمح بالتضمين.',
  'widget.edit_x': 'تعديل {type}',
  'widget.new_x': 'إضافة {type}',
  'widget.empty_title': 'لا توجد أدوات بعد',
  'widget.empty_desc': 'أنشئ أداة لإضافة محتوى متجدد إلى تخطيطاتك.',
  'widget.this_widget': 'هذه الأداة',
  'widget.duplicate_hint': 'إنشاء نسخة مستقلة لتخصيصها لشاشة أخرى',
  'widget.copy_name': '{name} (نسخة)',

  // ---- slides ----
  'slides.slide.copy_name': '{name} (نسخة)',

  // ---- widget ----
  'widget.toast.duplicated': 'تم التكرار، و"{name}" جاهزة للتعديل',
  'widget.toast.saved': 'تم حفظ الأداة',
  'widget.toast.deleted': 'تم حذف الأداة',
  'widget.toast.preview_failed': 'فشلت المعاينة',
  'widget.type.slide.name': 'شريحة',

  // ---- slides ----
  'slides.tab_slide': 'شريحة',
  'slides.tap.which': 'شريحة',

  // ---- templates ----
  'templates.kind_slide': 'شريحة',

  // ---- widget ----
  'widget.type.clock.name': 'ساعة',

  // ---- slides ----
  'slides.kind.clock': 'ساعة',

  // ---- designer ----
  'designer.el.clock': 'ساعة',

  // ---- widget ----
  'widget.type.clock.desc': 'ساعة رقمية مع التاريخ',
  'widget.type.weather.name': 'الطقس',

  // ---- designer ----
  'designer.el.weather': 'الطقس',

  // ---- data_sources ----
  'data_sources.kind.weather': 'الطقس',

  // ---- trust ----
  'trust.int.weather': 'الطقس',
  'trust.feature.weather': 'الطقس',

  // ---- forecast ----
  'forecast.weather': 'الطقس',

  // ---- widget ----
  'widget.type.weather.desc': 'حالة الطقس الحالية',
  'widget.type.radar.name': 'رادار الطقس',
  'widget.type.radar.desc': 'رادار أمطار متحرك على خريطة مركزها موقع الشاشة',
  'widget.type.rss.name': 'شريط أخبار',
  'widget.type.rss.desc': 'خلاصة RSS متحركة',
  'widget.type.text.name': 'نص / HTML',
  'widget.type.text.desc': 'نص أو محتوى HTML خاص بك',
  'widget.type.webpage.name': 'صفحة ويب',

  // ---- designer ----
  'designer.el.webpage': 'صفحة ويب',

  // ---- widget ----
  'widget.type.webpage.desc': 'تضمين صفحة ويب',
  'widget.type.social.name': 'جدار التواصل الاجتماعي',
  'widget.type.social.desc': 'منشورات تراجعها أنت من Instagram وFacebook وYouTube وX وBluesky وMastodon',
  'widget.type.directory_board.name': 'لوحة الدليل',
  'widget.type.directory_board.desc': 'دليل متحرك للمستأجرين أو الغرف في الردهات',
  'widget.type.directory_search.name': 'البحث في الدليل',
  'widget.type.directory_search.desc': 'بحث تفاعلي في لوحة الدليل',
  'widget.type.transition.desc': 'انتقال متحرك بين عناصر قائمة التشغيل',
  'widget.trans.shader': 'التأثير',
  'widget.trans.multi_hint': 'اختر تأثيرًا أو أكثر. إذا اخترت عدة تأثيرات فسيستخدم المشغّل واحدًا مختلفًا كل مرة (انقر على اسم لمعاينته وضبطه).',
  'widget.trans.params': 'المعاملات',
  'widget.trans.duration': 'المدة (مللي ثانية)',
  'widget.trans.scope': 'يُطبَّق على',

  // ---- member_groups ----
  'member_groups.col.applies': 'يُطبَّق على',
  'member_groups.applies': 'يُطبَّق على',

  // ---- widget ----
  'widget.trans.scope_next': 'العنصر التالي فقط (متقدم)',
  'widget.trans.scope_all': 'كل عنصر في منطقته (موصى به)',
  'widget.trans.scope_hint': 'يشمل الانتقال كل العناصر في منطقته: القائمة كلها عند العرض بملء الشاشة، أو منطقة واحدة من التخطيط. اختر المنطقة من سطر قائمة التشغيل. استخدم "العنصر التالي فقط" لتأثير مختلف في موضع واحد.',
  'widget.trans.play': 'تشغيل',
  'widget.trans.pause': 'إيقاف مؤقت',

  // ---- creq ----
  'creq.form.set_paused': 'إيقاف مؤقت',

  // ---- cloud_folders ----
  'cloud_folders.pause': 'إيقاف مؤقت',

  // ---- platform ----
  'platform.rollouts.act.pause': 'إيقاف مؤقت',

  // ---- widget ----
  'widget.trans.unavailable': 'معاينة الانتقال غير متاحة',
  'widget.trans.upload': 'رفع ملف ‎.glsl',
  'widget.trans.upload_hint': 'انتقال خاص بك، يبقى في مساحة العمل هذه.',
  'widget.trans.uploaded': 'تم رفع الانتقال',
  'widget.trans.compile_error': 'فشلت ترجمة ملف التأثير (shader)',
  'widget.dirsearch.source_label': 'لوحة الدليل',
  'widget.dirsearch.source_hint': 'تقرأ المدخلات مباشرة من اللوحة المحددة، دون نسخ أي شيء.',
  'widget.dirsearch.source_empty': 'أنشئ لوحة دليل أولًا، فهذه الأداة تبحث في لوحة موجودة.',
  'widget.dirsearch.title_label': 'العنوان',
  'widget.dir.title_label': 'العنوان',

  // ---- kiosk ----
  'kiosk.title_label': 'العنوان',

  // ---- creq ----
  'creq.form.title_label': 'العنوان',

  // ---- calendar ----
  'calendar.widget.title': 'العنوان',

  // ---- menu ----
  'menu.title': 'العنوان',

  // ---- a11y ----
  'a11y.part.title': 'العنوان',

  // ---- widget ----
  'widget.dirsearch.title_placeholder': 'ابحث عن مستأجر',
  'widget.dirsearch.logo_label': 'الشعار (اختياري)',
  'widget.dir.logo_label': 'الشعار (اختياري)',
  'widget.dirsearch.placeholder_label': 'النص الإرشادي في مربع البحث',
  'widget.dirsearch.placeholder_hint': 'اكتب اسمًا أو رقم مكتب أو قسمًا…',
  'widget.dirsearch.theme': 'السمة',
  'widget.dir.theme': 'السمة',

  // ---- social ----
  'social.w_theme': 'السمة',

  // ---- bi ----
  'bi.w_theme': 'السمة',

  // ---- widget ----
  'widget.dirsearch.keyboard_label': 'إظهار لوحة المفاتيح على الشاشة',
  'widget.dirsearch.no_matches': 'لا توجد نتائج مطابقة',
  'widget.dirsearch.hint': 'ابدأ الكتابة للبحث في الدليل…',
  'widget.field.name': 'اسم الأداة',
  'widget.field.format': 'الصيغة',

  // ---- designer ----
  'designer.prop.format': 'الصيغة',

  // ---- widget ----
  'widget.field.format_12h': '12 ساعة',
  'widget.field.format_24h': '24 ساعة',
  'widget.field.timezone_hint': 'اسم IANA، مثل Asia/Riyadh. لا يصلح اسم بلد أو فارق GMT.',
  'widget.field.use_dashboard_timezone': 'استخدام المنطقة الزمنية للوحة التحكم',
  'widget.field.use_server_timezone': 'استخدام المنطقة الزمنية للخادم',
  'widget.field.show_seconds': 'إظهار الثواني',

  // ---- designer ----
  'designer.prop.show_seconds': 'إظهار الثواني',

  // ---- widget ----
  'widget.field.show_date': 'إظهار التاريخ',
  'widget.field.date_format': 'صيغة التاريخ',
  'widget.field.date_format_full': 'كاملة: الأربعاء، 3 سبتمبر 2026',
  'widget.field.date_format_long': 'طويلة: 3 سبتمبر 2026',
  'widget.field.date_format_medium': 'متوسطة: 3 سبتمبر 2026 (الشهر مختصر)',
  'widget.field.date_format_short': 'قصيرة: 09/03/26',
  'widget.field.date_position': 'موضع التاريخ',
  'widget.field.date_position_below': 'أسفل الوقت',
  'widget.field.date_position_above': 'أعلى الوقت',
  'widget.field.date_position_left': 'يسار الوقت',
  'widget.field.date_position_right': 'يمين الوقت',
  'widget.field.date_font_size_px': 'حجم التاريخ (px)',
  'widget.field.date_color': 'لون التاريخ',
  'widget.field.locale': 'لغة التواريخ والأوقات',
  'widget.field.locale_hint': 'رمز BCP-47، مثل ar-EG. اتركه فارغًا لاستخدام لغة الشاشة نفسها.',
  'widget.field.layout_vertical': 'فوق بعضها',
  'widget.field.layout_horizontal': 'جنبًا إلى جنب',
  'widget.field.show_location': 'إظهار اسم المدينة',
  'widget.field.weather_locale_hint': 'رمز من حرفين، مثل ar. الفارغ يستخدم لغة مزوّد الخدمة الافتراضية (الإنجليزية).',
  'widget.field.font_size': 'حجم الخط',
  'widget.field.font_size_px': 'حجم الخط (px)',
  'widget.field.location_placeholder': 'المدينة، المنطقة',
  'widget.field.location_source_screen': 'موقع الشاشة (معلومات الجهاز)',
  'widget.field.location_source_widget': 'مكان محدد هنا',
  'widget.field.location_source_hint': 'مع موقع الشاشة تعرض أداة واحدة المكان الصحيح على كل شاشة. الشاشة التي لا موقع لها تستخدم المكان أدناه.',
  'widget.field.timezone_from_screen': 'استخدام المنطقة الزمنية للشاشة',
  'widget.field.timezone_from_screen_hint': 'تعرض كل شاشة توقيتها المحلي (معلومات الجهاز). تُستخدم المنطقة أدناه إذا لم تكن للشاشة منطقة.',
  'widget.field.latitude': 'خط العرض',

  // ---- config_copy ----
  'config_copy.field.latitude': 'خط العرض',

  // ---- widget ----
  'widget.field.longitude': 'خط الطول',

  // ---- config_copy ----
  'config_copy.field.longitude': 'خط الطول',

  // ---- widget ----
  'widget.field.radar_label': 'التسمية',

  // ---- designer ----
  'designer.prop.label': 'التسمية',

  // ---- kiosk ----
  'kiosk.label_placeholder': 'التسمية',

  // ---- signs ----
  'signs.field.label': 'التسمية',
  'signs.tpl.reception.row_label': 'التسمية',

  // ---- widget ----
  'widget.field.radar_label_hint': 'تظهر في الزاوية. مع موقع الشاشة يُستخدم اسم مكان الشاشة.',
  'widget.field.radar_zoom': 'التكبير',
  'widget.field.radar_zoom_hint': 'القيمة 3 تعرض إقليمًا كاملًا، و10 تعرض مدينة واحدة. أقصى تفاصيل الرادار عند 7 تقريبًا.',
  'widget.field.radar_opacity': 'شفافية الرادار',
  'widget.field.radar_map_style': 'الخريطة',
  'widget.field.radar_map_dark': 'داكنة',
  'widget.dir.theme_dark': 'داكنة',

  // ---- calendar ----
  'calendar.widget.theme_dark': 'داكنة',

  // ---- menu ----
  'menu.theme.dark': 'داكنة',

  // ---- social ----
  'social.theme_dark': 'داكنة',

  // ---- bi ----
  'bi.theme_dark': 'داكنة',

  // ---- widget ----
  'widget.field.radar_map_light': 'فاتحة',
  'widget.dir.theme_light': 'فاتحة',

  // ---- calendar ----
  'calendar.widget.theme_light': 'فاتحة',

  // ---- menu ----
  'menu.theme.light': 'فاتحة',

  // ---- social ----
  'social.theme_light': 'فاتحة',

  // ---- bi ----
  'bi.theme_light': 'فاتحة',

  // ---- widget ----
  'widget.field.radar_animate': 'تحريك آخر ساعتين',
  'widget.field.radar_show_label': 'إظهار المكان ووقت الرادار',
  'widget.field.radar_own_tiles': 'استخدام خرائطك الخاصة (اختياري)',
  'widget.field.radar_tile_url': 'رابط أجزاء الخريطة',
  'widget.field.radar_tile_url_hint': 'عنوان https يحتوي على {z} و{x} و{y} من مزوّد خرائط لديك مفتاح له. اتركه فارغًا لاستخدام الخريطة المدمجة.',
  'widget.field.radar_tile_attribution': 'مصدر الخريطة',
  'widget.field.radar_sources': 'الرادار: RainViewer. الخريطة المدمجة: Natural Earth (ملكية عامة).',
  'widget.field.units': 'الوحدات',

  // ---- data_sources ----
  'data_sources.weather_units_label': 'الوحدات',

  // ---- widget ----
  'widget.field.units_imperial': 'إمبراطورية (°F)',
  'widget.field.units_metric': 'مترية (°C)',
  'widget.field.feed_url': 'رابط الخلاصة',

  // ---- designer ----
  'designer.prop.feed_url': 'رابط الخلاصة',

  // ---- data_sources ----
  'data_sources.feed_url': 'رابط الخلاصة',

  // ---- widget ----
  'widget.field.scroll_speed_seconds': 'سرعة التمرير (بالثواني)',
  'widget.field.max_items': 'الحد الأقصى للعناصر',
  'widget.field.html_content': 'محتوى HTML',
  'widget.field.css_optional': 'CSS (اختياري)',
  'widget.field.url': 'الرابط',
  'widget.field.zoom_pct': 'التكبير (%)',
  'widget.field.refresh_interval': 'فترة التحديث (بالثواني، 0 = أبدًا)',
  'widget.field.platform': 'المنصة',

  // ---- grouprules ----
  'grouprules.field.platform': 'المنصة',

  // ---- widget ----
  'widget.field.platform_twitter': 'Twitter/X',
  'widget.field.platform_instagram': 'Instagram',

  // ---- social ----
  'social.kind_instagram': 'Instagram',

  // ---- widget ----
  'widget.field.query': 'الاستعلام',
  'widget.field.query_placeholder': '@handle أو ‎#hashtag',
  'widget.picker.default_title': 'اختيار صورة',
  'widget.picker.select_logo': 'اختيار الشعار',
  'widget.picker.select_bg_images': 'اختيار صور الخلفية',
  'widget.picker.search': 'البحث في الصور...',
  'widget.picker.no_matches': 'لا توجد نتائج مطابقة.',
  'widget.picker.upload': 'رفع صورة',
  'widget.picker.drop_hint': 'أو أفلت صورة هنا لرفعها.',
  'widget.picker.uploading': 'جارٍ الرفع…',

  // ---- signs ----
  'signs.brand.uploading': 'جارٍ الرفع…',

  // ---- widget ----
  'widget.picker.uploading_pct': 'جارٍ الرفع… {pct}%',

  // ---- creq ----
  'creq.pub.uploading': 'جارٍ الرفع… {pct}%',

  // ---- widget ----
  'widget.picker.not_an_image': 'لا يمكن استخدام غير ملفات الصور هنا.',
  'widget.picker.no_images': 'لا توجد صور بعد. استخدم "رفع صورة" أو أفلت واحدة هنا.',
  'widget.dir.title_placeholder': 'مبنى النخيل',
  'widget.dir.footer_text_label': 'نص التذييل',

  // ---- kiosk ----
  'kiosk.footer_text': 'نص التذييل',

  // ---- widget ----
  'widget.dir.footer_placeholder': 'للاستفسار عن التأجير: اتصل بـ...',
  'widget.dir.bg_images_label': 'صور الخلفية (اختياري)',
  'widget.dir.bg_images_hint': 'تتبدل الصور تدريجيًا كل 15 ثانية بشفافية 30%. أضف عدة صور للتناوب.',
  'widget.dir.add_bg_image': '+ إضافة صورة خلفية',
  'widget.dir.scroll_speed': 'سرعة التمرير',
  'widget.dir.speed_slow': 'بطيئة',
  'widget.dir.speed_medium': 'متوسطة',
  'widget.dir.speed_fast': 'سريعة',
  'widget.dir.columns_auto': 'تلقائي',
  'widget.dir.categories': 'الفئات',
  'widget.dir.add_category': '+ إضافة فئة',
  'widget.dir.import_btn': 'استيراد من JSON / CSV',
  'widget.dir.import_hint': 'الصق JSON أو CSV/TSV أو قائمة مستأجرين بسيطة لتعبئة الحقول أدناه تلقائيًا.',
  'widget.dir.import_title': 'استيراد بيانات الدليل',
  'widget.dir.import_desc': 'الصق JSON أو جدول CSV/TSV أو قائمة بصيغة "رقم الغرفة ثم الاسم". تتحول الطوابق أو الأقسام إلى فئات، وتُكتشف الغرف والأسماء والتفاصيل والتوفر تلقائيًا.',
  'widget.dir.import_placeholder': "الصق هنا، مثلًا:\n{ \"company\": \"…\", \"tenantsByFloor\": { \"First Floor\": [ { \"room\": \"110\", \"name\": \"…\" } ] } }\n\n…أو CSV:\nFloor,Room,Name,Details,Available\nFirst Floor,110,Bodied By Rico,,no",
  'widget.dir.import_replace': 'استبدال الفئات الموجودة (ألغِ التحديد للإضافة إليها)',
  'widget.dir.import_populate': 'تعبئة النموذج',
  'widget.dir.import_done': 'تم الاستيراد: الفئات {cats}، والمدخلات {entries}.',
  'widget.dir.import_warn_bg': 'تم تخطي أسماء صور خلفية ({n}) لأنها أسماء ملفات لا روابط. أضفها من "إضافة صورة خلفية".',
  'widget.dir.import_warn_noheader': 'لم يُعثر على صف عناوين، فاستُنتجت الأعمدة من مواضعها. أضف صف عناوين (مثل Floor,Room,Name,Details) لمطابقة دقيقة.',
  'widget.dir.import_warn_nosections': 'لم يُعثر على أقسام، فوُضع كل شيء في فئة واحدة. استخدم عناوين مثل "Second Floor:" للتقسيم حسب الطابق.',
  'widget.dir.import_err_empty': 'لا يوجد ما يُستورد. الصق JSON أو CSV أو قائمة مستأجرين.',
  'widget.dir.import_err_norows': 'لم يُعثر على صفوف. راجع الصيغة: JSON أو CSV/TSV أو قائمة "رقم الغرفة ثم الاسم".',
  'widget.dir.add_entry': '+ إضافة مدخل',
  'widget.dir.empty_categories': 'أضف أول طابق أو قسم للبدء',
  'widget.dir.no_entries': 'لا توجد مدخلات بعد',
  'widget.dir.entry': 'مدخل',
  'widget.dir.entries': 'مدخلات',
  'widget.dir.collapse': 'طي',

  // ---- player_debug ----
  'player_debug.collapse': 'طي',

  // ---- widget ----
  'widget.dir.expand': 'توسيع',

  // ---- player_debug ----
  'player_debug.expand': 'توسيع',

  // ---- widget ----
  'widget.dir.delete_category': 'حذف الفئة',
  'widget.dir.delete_entry': 'حذف المدخل',
  'widget.dir.unnamed': '(بلا اسم)',
  'widget.dir.confirm_delete_category': 'هل تريد حذف الفئة "{name}" وكل مدخلاتها؟',
  'widget.dir.category_name_placeholder': 'مثال: الطابق الأول',
  'widget.dir.entry_id_placeholder': '101',
  'widget.dir.entry_name_placeholder': 'اسم المستأجر',
  'widget.dir.entry_subtitle_placeholder': 'التفاصيل (اختياري)',
  'widget.dir.available': 'متاح',
  'widget.dir.choose_logo': 'اختيار الشعار',
  'widget.dir.no_bg_images': 'لم تُختر صور خلفية',
  'widget.edit_slide_widget': 'تعديل أداة الشريحة',
  'widget.slide_source': 'الشريحة {number} من {count} في {deck}',
  'widget.slide_rename_hint': 'نشر عرض الشرائح من جديد يعيد اسم الأداة إلى أصله. غيّر اسم الشريحة من صفحة الشرائح ليبقى التغيير.',
  'widget.slide_unlinked': 'لم يُعثر على شريحة مطابقة في العروض الحالية.',
  'widget.not_found': 'لم تعد هذه الأداة متاحة.',
  'widget.plugin_submit.title': 'إرسال إضافة برمجية',
  'widget.plugin_submit.desc': 'ارفع ملف ‎.zip ليراجعه مشغّل الخادم. لن تعمل الإضافة حتى يوافق على هذه النسخة تحديدًا ويفعّلها ويعيد تشغيل الخادم.',
  'widget.plugin_submit.cta': 'إرسال ملف zip',
  'widget.plugin_submit.ok': 'تم الإرسال، وهي بانتظار موافقة مشغّل الخادم.',
  'widget.plugin_submit.pending': 'بانتظار الموافقة',

  // ---- admin ----
  'admin.plugins.pending': 'بانتظار الموافقة',

  // ---- widget ----
  'widget.web.interactive': 'تفاعلية (كشك للزوار)',
  'widget.web.interactive_hint': 'يمكن للزوار اللمس والتمرير وتعبئة النماذج. تتوقف قائمة التشغيل مؤقتًا أثناء استخدام الصفحة، وبعد مغادرة الزائر تُعاد الصفحة إلى بدايتها ويُمسح كل ما فعله. بملء الشاشة فقط. الدعم كامل على Android ومشغّلي Windows وRaspberry Pi الأصليين وBrightSign، أما شاشات الويب وwebOS وTizen فتحصل على نسخة محدودة لا تستطيع مسح بيانات الموقع أو حظر المواقع الأخرى.',
  'widget.web.idle_timeout': 'إعادة الضبط بعد هذا العدد من الثواني دون لمس',
  'widget.web.allowed_domains': 'مواقع أخرى يُسمح للزوار بفتحها',
  'widget.web.allowed_domains_ph': 'مثال: checkout.example.com, maps.example.com',
  'widget.web.allowed_domains_hint': 'موقع الصفحة نفسها مسموح به دائمًا، وتُحظر الروابط إلى أي مكان آخر.',
  'widget.web.home_button': 'إظهار زر الرئيسية بعد مغادرة الزائر لصفحة البداية',
  'widget.web.idle_warning': 'عد تنازلي "هل ما زلت هنا؟" قبل إعادة الضبط',
  'widget.web.idle_warning_off': 'متوقف (إعادة الضبط فورًا)',
  'widget.web.idle_warning_sec': '{n} ثانية',
  'widget.web.idle_warning_hint': 'يمنح الزائر لحظة للمس الشاشة والمتابعة. مفيد للمتاجر، ويمكن إيقافه في صفحات المعلومات.',
  'widget.web.wipe_site_data': 'مسح ملفات الارتباط وبيانات الموقع بعد كل زائر',
  'widget.web.wipe_site_data_hint': 'أوقفه لصفحات المعلومات التي لا تحتوي على ما يحتاج إلى حماية (القوائم وأسعارها والخرائط)، فتبقى موافقة ملفات الارتباط واللغة المختارة. يحصل كل زائر رغم ذلك على صفحة جديدة وسجل ونماذج فارغة. تتشارك كل صفحات الويب على الشاشة بيانات التخزين، فمسح عنصر آخر عليها يمسحها أيضًا. يحتفظ مشغّلا Windows وRaspberry Pi بملفات الارتباط دون بيانات الموقع، ويمسح BrightSign دائمًا.',
  'widget.web.keep_consent': 'الإبقاء على موافقة ملفات الارتباط بين الزوار',
  'widget.web.keep_consent_hint': 'تبقى ملفات الموافقة للمواقع المسموح بها فقط، ويُمسح بعد كل زائر تسجيل الدخول والسلة وكل ما عداها. أدوات الموافقة التي تحفظ الاختيار في localStorage بدلًا من ملف ارتباط ستسأل من جديد.',
  'widget.web.keep_cookie_names': 'ملفات ارتباط أخرى للإبقاء عليها',
  'widget.web.keep_cookie_names_ph': 'مثال: shop_consent, cc_*',
  'widget.web.keep_cookie_names_hint': 'أدوات الموافقة الشائعة معروفة مسبقًا (Cookiebot وOneTrust وIAB TCF وCookieYes وComplianz وBorlabs وiubenda وDidomi وغيرها). علامة * في النهاية تطابق أي بادئة. لا تضف هنا أبدًا ملف تسجيل دخول أو سلة.',
  'widget.web.attract': 'عرض جذاب عندما لا يستخدم أحد الشاشة',
  'widget.web.attract_hint': 'بعد فترة دون لمس تعرض الشاشة قائمة تشغيل تختارها (صور أو عروض)، وتعيد أول لمسة هذه الصفحة. تلك اللمسة توقظ الشاشة فقط ولا تضغط على شيء في الصفحة. يعمل على Android وWindows وRaspberry Pi وشاشات الويب، وتتجاهله المشغّلات الأخرى. تعرض Android وWindows وRaspberry Pi الصور والفيديوهات فقط وتتخطى الأدوات، أما شاشات الويب فتعرض كل شيء عدا YouTube.',
  'widget.web.attract_idle': 'البدء بعد هذا العدد من الدقائق دون لمس',
  'widget.web.attract_idle_hint': 'القيمة 0 توقف العرض الجذاب. لا يبدأ أبدًا بينما يستخدم زائر الصفحة.',
  'widget.web.attract_playlist': 'قائمة العرض الجذاب',
  'widget.web.attract_playlist_none': 'اختر قائمة تشغيل',
  'widget.web.attract_quiet': 'ساعات الهدوء (اختياري)',
  'widget.web.attract_quiet_to': 'إلى',
  'widget.web.attract_quiet_hint': 'لا يبدأ العرض بين هذين الوقتين، ويتوقف إن كان جاريًا عند بدايتهما. يمكن أن تمتد الفترة إلى ما بعد منتصف الليل (22:00 إلى 07:00). اتركهما فارغين لإلغائها.',
  'widget.web.zoom_hint': 'ينطبق التكبير % أعلاه على الصفحة التفاعلية أيضًا: 150 يعرض موقع سطح المكتب كأن الشاشة بثلثي حجمها.',
  'widget.web.support': 'على شاشات مساحة العمل هذه: دعم كامل {full}، ومحدود (دون مسح) {framed}، وتظهر كصفحة عادية {none}.',
  'widget.type.menu_board.name': 'قائمة الطعام',
  'widget.type.menu_board.desc': 'أسعار وأقسام وأصناف نافدة للمطاعم والمقاهي',
  'widget.type.cloud_doc.name': 'مستند سحابي',

  // ---- cloud_folders ----
  'cloud_folders.intro_widget': 'مستند سحابي',

  // ---- widget ----
  'widget.type.cloud_doc.desc': 'ملف Google Slides أو Docs أو Sheets، أو ملف PowerPoint أو Word أو Excel من OneDrive أو SharePoint',
  'widget.cloud.url': 'رابط المستند',
  'widget.cloud.url_hint': 'Google: ملف ← مشاركة ← نشر على الويب (أو المشاركة مع "أي شخص لديه الرابط") ثم الصق الرابط. OneDrive أو SharePoint: ملف ← مشاركة ← تضمين، ثم الصق كود التضمين أو رابطه.',
  'widget.cloud.delay': 'الثواني لكل شريحة (Slides وPowerPoint)',
  'widget.cloud.refresh': 'إعادة التحميل كل (بالدقائق)',
  'widget.cloud.refresh_hint': 'عدد مرات جلب الشاشات لأحدث نسخة. إذا تُرك فارغًا فكل 5 دقائق لـ Docs وSheets، وأبدًا لـ Slides (تتحدّث بنفسها). القيمة 0 تعني أبدًا.',
  'widget.cloud.open': 'فتح في علامة تبويب جديدة',
  'widget.cloud.kind_slides': 'شرائح',

  // ---- history ----
  'history.slides': 'شرائح',

  // ---- widget ----
  'widget.cloud.kind_doc': 'مستند',
  'widget.cloud.kind_sheet': 'جدول بيانات',
  'widget.cloud.kind_office': 'مستند Office',
  'widget.cloud.preview_note': 'تظهر مستندات Google وMicrosoft على شاشاتك لكن لا تظهر في هذه المعاينة، لأنها تعمل بمعزل عن لوحة التحكم حفاظًا على أمانك. استخدم "فتح في علامة تبويب جديدة" في المحرر للتحقق من المستند.',
  'widget.type.bi_dashboard.name': 'لوحة BI',
  'widget.type.bi_dashboard.desc': 'لوحة Grafana أو Power BI أو Tableau محدّثة دائمًا',
  'widget.type.room_display.name': 'شاشة غرفة الاجتماعات',
  'widget.type.room_display.desc': 'متاحة أو مشغولة، مع اجتماعات اليوم والحجز الفوري، للشاشة خارج غرفة الاجتماعات',
  'widget.lib.all': 'كل الأدوات',
  'widget.lib.unused': 'أدوات غير مستخدمة',
  'widget.lib.used_n_one': 'مستخدمة في مكان واحد',
  'widget.lib.used_n_other': 'مستخدمة في {n} مكان',
  'widget.lib.used_n_two': 'مستخدمة في مكانين',
  'widget.lib.used_n_few': 'مستخدمة في {n} أماكن',
  'widget.lib.used_n_many': 'مستخدمة في {n} مكانًا',
  'widget.lib.views_note': 'المضافة حديثًا: آخر {days} من الأيام. غير المستخدمة: ليست في أي قائمة تشغيل أو جدول أو شاشة.',
  'widget.lib.search_label': 'البحث في الأدوات',
  'widget.lib.search_placeholder': 'البحث في الأدوات بالاسم',
  'widget.lib.source_all': 'كل المصادر',
  'widget.lib.source_workspace': 'مساحة العمل هذه',
  'widget.lib.source_template': 'القوالب المشتركة',
  'widget.type.queue.name': 'الرقم الحالي',

  // ---- queue ----
  'queue.widget.label_ph': 'الرقم الحالي',
  'queue.pub.now_serving': 'الرقم الحالي',
  'queue.staff.now_serving': 'الرقم الحالي',
  'queue.dash.now_serving': 'الرقم الحالي',

  // ---- widget ----
  'widget.type.queue.desc': 'الرقم الذي يُخدم الآن من الطابور، مع تنبيه صوتي اختياري عند تغيّره',
  'widget.type.curbside.name': 'الاستلام من السيارة',

  // ---- curbside ----
  'curbside.staff.title': 'الاستلام من السيارة',
  'curbside.dash.new_default': 'الاستلام من السيارة',

  // ---- widget ----
  'widget.type.curbside.desc': 'السيارات المنتظرة للاستلام: رقم الطلب والموقف والحالة، دون أي أسماء',
  'widget.type.calendar.name': 'التقويم',

  // ---- data_sources ----
  'data_sources.kind.ical': 'التقويم',

  // ---- rooms ----
  'rooms.source': 'التقويم',

  // ---- widget ----
  'widget.type.calendar.desc': 'اليوم والأيام القليلة القادمة من تقاويمك، مع عد تنازلي لأعياد الميلاد والعطلات والخطط',

  // ---- slides ----
  'slides.ai.placeholder': 'صف الشريحة، مثل "تخفيضات الخريف، خصم 40%، خط عريض"',
  'slides.ai.generate': 'إنشاء شريحة',
  'slides.ai.settings': 'إعدادات الذكاء الاصطناعي',

  // ---- designer ----
  'designer.ai.settings': 'إعدادات الذكاء الاصطناعي',

  // ---- slides ----
  'slides.ai.working': 'جارٍ الإنشاء...',
  'slides.ai.need_prompt': 'اكتب أولًا ما تريد أن تقوله الشريحة',
  'slides.ai.done': 'أُنشئت العناصر ({n}). زر التراجع يعيد الشريحة السابقة، واحفظ فقط إذا أعجبتك',
  'slides.ai.moved_on': 'تغيّرت الشريحة أثناء الإنشاء، لذا لم يُستبدل شيء',
  'slides.ai.failed': 'تعذّر إنشاء هذه الشريحة',
  'slides.ai.replace_warn': 'يحل هذا محل كل ما في الشريحة الحالية.',
  'slides.ai.change': "تغيير هذه الشريحة",
  'slides.ai.change_title': "اكتب تغييرًا، مثل «كبّر العنوان». يبقى كل شيء آخر كما هو.",
  'slides.ai.change_undo': "التراجع عن هذا التغيير",
  'slides.ai.changed': "التغييرات المنفذة: {n}",
  'slides.ai.need_change': "اكتب أولًا ما تريد تغييره، مثل «كبّر العنوان»",
  'slides.ai.nothing_to_change': "لا يوجد في هذه الشريحة ما يمكن تغييره بعد",
  'slides.template_modal_title': 'إنشاء عرض شرائح جديد',
  'slides.all_decks': 'كل العروض',
  'slides.deck_name_label': 'اسم العرض',
  'slides.deck_name_placeholder': 'مثال: قاعة الاجتماعات 1 أو شرائح العروض',
  'slides.choose_template': 'اختيار القالب',
  'slides.tpl_blank_title': '✨ عرض شرائح فارغ',
  'slides.tpl_blank_desc': 'ابدأ من الصفر بشريحة عنوان بسيطة (16:9).',
  'slides.tpl_room_title': '📅 لافتة باب غرفة الاجتماعات (ورق إلكتروني 800×480)',
  'slides.tpl_room_desc': 'مهيأ لشاشة Seeed Studio reTerminal Sticky مع حالة متاحة/مشغولة مباشرة.',
  'slides.tpl_waste_title': '🗑️ تذكير بجمع النفايات',
  'slides.tpl_waste_desc': 'يعرض موعد جمع النفايات القادم من بيانات التقويم.',
  'slides.create_deck_btn': 'إنشاء العرض',
  'slides.insert_var': '⚡ إدراج متغير...',
  'slides.field_no_value': 'لا توجد قيمة لـ {field} بعد. لا تعرض الشاشات شيئًا هنا حتى تتوفر.',
  'slides.tab_style': 'النمط',

  // ---- kiosk ----
  'kiosk.style': 'النمط',

  // ---- slides ----
  'slides.tab_motion': 'الحركة',
  'slides.prompt_rename_slide': 'الاسم الجديد للشريحة:',
  'slides.go_to_slide': 'الانتقال إلى الشريحة {number} من {count}',
  'slides.source_missing': 'لم تعد هذه الشريحة موجودة في العرض.',
  'slides.edit.toolbar': 'الترتيب',
  'slides.edit.canvas': 'مساحة الشريحة',
  'slides.edit.aspect_custom': 'مخصص…',
  'slides.shapes.layout_for': 'التخطيط لـ:',
  'slides.shapes.main': '{ratio} (الأساسي)',
  'slides.shapes.add': '+ إضافة شكل',
  'slides.shapes.remove': 'إزالة {ratio}',
  'slides.shapes.remove_confirm': 'هل تريد إزالة تخطيط {ratio}؟ تحتفظ الشرائح بمحتواها وتخطيطها الأساسي.',
  'slides.shapes.hint': 'النقل وتغيير الحجم هنا يغيّران هذا التخطيط فقط. النصوص والصور والإعدادات مشتركة.',
  'slides.shapes.reset_element': 'إعادة هذا العنصر إلى التخطيط الأساسي',
  'slides.edit.aspect_w': 'عرض الشكل المخصص',
  'slides.edit.aspect_h': 'ارتفاع الشكل المخصص',
  'slides.edit.led_grid': 'شبكة LED',
  'slides.edit.aspect_wall': "جدار فيديو",
  'slides.edit.led_grid_hint': 'رسم مصابيح شريط أو مصفوفة LED فوق مساحة الشريحة لمعرفة موضع النص',
  'slides.edit.led_cols': 'عدد مصابيح LED أفقيًا',
  'slides.edit.led_rows': 'عدد مصابيح LED عموديًا',
  'slides.edit.led_match': 'مطابقة شاشة LED',
  'slides.edit.led_match_pick': 'مطابقة شاشة…',
  'slides.edit.led_match_none': 'لا توجد شاشات LED',
  'slides.edit.led_approx': 'المقاس {size} أطول من الحد المسموح للشكل، لذا فمساحة الشريحة {aspect} وهو أقرب شكل إليه',
  'slides.edit.nothing_selected': 'لم يُحدد شيء. انقر على عنصر في الشريحة، أو اسحب لتحديد عدة عناصر.',
  'slides.edit.resize': 'تغيير الحجم',
  'slides.edit.undo': 'تراجع',
  'slides.edit.redo': 'إعادة',
  'slides.edit.front': 'إحضار إلى المقدمة',
  'slides.edit.forward': 'إحضار للأمام',
  'slides.edit.backward': 'إرسال للخلف',
  'slides.edit.back': 'إرسال إلى الخلفية',
  'slides.edit.align_left': 'محاذاة لليسار',
  'slides.edit.align_center': 'محاذاة للوسط أفقيًا',
  'slides.edit.align_right': 'محاذاة لليمين',
  'slides.edit.align_top': 'محاذاة للأعلى',
  'slides.edit.align_middle': 'محاذاة للوسط عموديًا',
  'slides.edit.align_bottom': 'محاذاة للأسفل',
  'slides.edit.distribute_h': 'توزيع أفقي',
  'slides.edit.distribute_v': 'توزيع عمودي',
  'slides.edit.ungroup': 'فك التجميع',
  'slides.edit.in_group': 'ضمن مجموعة: النقر على مساحة الشريحة يحدد المجموعة كلها. استخدم Alt+نقر، أو انقر عليه هنا، لتحديده وحده.',
  'slides.edit.snap': 'الالتصاق بخطوط الإرشاد (اضغط Alt لتجاوزه)',
  'slides.edit.match_aspect': 'مطابقة نسبة العرض إلى الارتفاع الأصلية',
  'slides.edit.too_many': 'الحد الأقصى للعناصر في الشريحة {max}.',
  'slides.edit.large_slide': 'تجاوز عدد عناصر هذه الشريحة {soft}. قد تتقطع الشرائح الكبيرة على المشغّلات الضعيفة، فاختبرها على أبطأ شاشة لديك.',
  'slides.edit.over_limit_elements': 'في الشريحة {slide} عدد من العناصر يبلغ {count}، والحد الأقصى على هذا الخادم {max}. لم يُحفظ شيء. أزل بعضها أو قسّم الشريحة إلى اثنتين.',
  'slides.edit.over_limit_fields': 'في الشريحة {slide} عدد من حقول النص يبلغ {count}، والحد الأقصى على هذا الخادم {max}. لم يُحفظ شيء. أزل بعضها أو قسّم الشريحة إلى اثنتين.',
  'slides.edit.over_limit_media': 'في الشريحة {slide} عدد من الصور والفيديوهات يبلغ {count}، والحد الأقصى على هذا الخادم {max}. لم يُحفظ شيء. أزل بعضها أو قسّم الشريحة إلى اثنتين.',
  'slides.tool.lettering_needs_ai': 'يحتاج النص الفني إلى توليد الصور بالذكاء الاصطناعي عبر خدمة الصور الخاصة بك. اضبطها من الإعدادات > الذكاء الاصطناعي.',
  'slides.tpl_room.room_name': 'غرفة الاجتماعات',

  // ---- signs ----
  'signs.sample.reception.eyebrow': 'غرفة الاجتماعات',

  // ---- slides ----
  'slides.tpl_room.next_meeting': 'الاجتماع القادم: {title} ({time})',
  'slides.tpl_room.sample_status': 'متاحة',

  // ---- admin ----
  'admin.free': 'مجاني',

  // ---- billing ----
  'billing.free': 'مجاني',

  // ---- slides ----
  'slides.tpl_room.sample_detail': 'متاحة حتى 14:00',
  'slides.tpl_room.sample_title': 'اجتماع الفريق',
  'slides.tpl_room.sample_time': '14:00',
  'slides.tpl_room.slide_name': 'حالة الغرفة',
  'slides.tpl_waste.headline': '🗑️ موعد جمع النفايات القادم',
  'slides.tpl_waste.date': 'التاريخ: {time}',
  'slides.tpl_waste.note': 'يرجى إخراج الحاوية إلى الرصيف قبل الساعة 6:00 صباحًا.',
  'slides.tpl_waste.sample_type': 'إعادة التدوير',
  'slides.tpl_waste.sample_time': 'الثلاثاء',
  'slides.tpl_waste.slide_name': 'جمع النفايات',
  'slides.new_deck': '+ عرض جديد',
  'slides.play_entrance': '▶ تشغيل حركة الدخول',
  'slides.play_exit': '▶ تشغيل حركة الخروج',
  'slides.text': 'نص',
  'slides.kind.body': 'نص',

  // ---- designer ----
  'designer.el.text': 'نص',
  'designer.prop.text': 'نص',

  // ---- queue ----
  'queue.widget.color': 'نص',

  // ---- curbside ----
  'curbside.widget.color': 'نص',
  'curbside.text.other': 'نص',

  // ---- signs ----
  'signs.field.body': 'نص',

  // ---- slides ----
  'slides.ds_no_data': 'لا توجد بيانات بعد: زامن هذا المصدر أولًا',
  'slides.ds_image.library': 'مكتبة المحتوى',
  'slides.ds_image.from_ds': 'من مصدر بيانات',
  'slides.ds_image.field': 'الحقل',
  'slides.ds_image.pick_field': 'اختر حقلًا يحتوي على رابط صورة',
  'slides.ds_image.fallback': 'حتى يتم التحميل',
  'slides.ds_image.note': 'ينزّل الخادم الصورة من هذا العنوان إلى المكتبة لتبقى متاحة على الشاشات دون اتصال، وتتحدّث مع الحقل عند كل مزامنة.',
  'slides.ds_image.pending': 'احفظ لجلب الصورة. ينزّلها الخادم في الخلفية، وحتى ذلك الحين، أو إذا تعذّر جلبها، تظهر الصورة أدناه (أو لا شيء).',
  'slides.ds_image.no_source': 'أضف مصدر بيانات وزامنه أولًا: يلزم حقل يحتوي على رابط صورة.',
  'slides.ds_image.text_hint': 'هذا لحقل يحتوي على عنوان صورة. لعرض نص الحقل، أضف عنصر نص واستخدم "{insert}" أسفل نصه.',
  'slides.none_option': '(بلا)',
  'slides.media_missing': 'الملف غير متاح',
  'slides.deck_music': 'الموسيقى',
  'slides.editor.music': 'الموسيقى',
  'slides.deck_music_level': 'المستوى',
  'slides.deck_music_sync': "المزامنة مع الشرائح",
  'slides.editor.music_level': 'المستوى',

  // ---- storage ----
  'storage.col_level': 'المستوى',

  // ---- slides ----
  'slides.qr.tracked_link': 'رابط متتبَّع',
  'slides.qr.not_tracked': 'غير متتبَّع',
  'slides.qr.tracked_help': 'اختر رابطًا من صفحة رموز QR لعدّ مرات المسح. يحمل الرمز عندها العنوان القصير، فيمكن تغيير وجهته لاحقًا دون تغيير هذه الشريحة.',
  'slides.qr.encodes': 'محتوى الرمز',
  'slides.qr.encodes_help': 'رابط أو رقم هاتف أو نص عادي. يُرسم الرمز على الخادم، فيعمل دون شبكة عند الشاشة.',
  'slides.qr.error_correction': 'تصحيح الأخطاء',
  'slides.qr.modules': 'لون المربعات',
  'slides.qr.code_background': 'خلفية الرمز',
  'slides.qr.contrast_help': 'اترك خلفية فاتحة وراء الرمز، فالكاميرا تقرؤه بالتباين، وفوق صورة قد لا يُقرأ أبدًا.',
  'slides.qr.private_address': 'العنوان {host} خاص، ولا تستطيع الهواتف خارج شبكتك فتح هذا الرمز. إذا كان رابطًا متتبَّعًا، فافتح لوحة التحكم من عنوانها العام واختر الرابط من جديد.',
  'slides.slide.voiceover': 'التعليق الصوتي',
  'slides.slide.track': 'المقطع',
  'slides.slide.vo_note': 'يعمل أثناء عرض هذه الشريحة ويتوقف عند تغيّرها، فالمقطع الأطول من مدة البقاء أعلاه يُقطع. الشاشات صامتة ما لم يُسمح لها بالصوت.',
  'slides.slide.colour': 'اللون',

  // ---- calendar ----
  'calendar.widget.colour': 'اللون',

  // ---- mixer ----
  'mixer.gfx_colour': 'اللون',

  // ---- slides ----
  'slides.slide.photo': 'الصورة',
  'slides.kind.image': 'الصورة',

  // ---- menu ----
  'menu.item_photo': 'الصورة',

  // ---- slides ----
  'slides.video_poster_note': 'يظهر أول إطار من الفيديو حتى يبدأ.',
  'slides.video_poster_photo_note': 'إذا لم توجد صورة، يُستخدم أول إطار من الفيديو.',
  'slides.slide.poster_note': 'تصبح الصورة أعلاه غلافًا يظهر أثناء تحميل الفيديو، ويبقى على أي شاشة لا تستطيع فك ترميزه. فيديو الخلفية صامت دائمًا، وتحدد قائمة التشغيل المنطقة ذات الصوت.',
  'slides.slide.dim': 'التعتيم',
  'slides.slide.dim_note': 'يعتّم ما خلف النص. الكلمات البيضاء فوق صورة ساطعة لا تُقرأ من بعيد، وهذا يحل المشكلة دون تعديل الصورة.',
  'slides.slide.colour_note': 'يظهر اللون أثناء تحميل الصورة، ويبقى إذا لم تُحمَّل.',
  'slides.slide.transparent': 'خلفية شفافة',
  'slides.slide.transparent_note': 'بلا لون خاص بها: تُظهر الشاشة ما خلف الشريحة، مثل منطقة تحتها (شريط علوي شفاف) أو لون القائمة أو الشاشة. تظل الصورة أو الفيديو المحددان أدناه ظاهرين. ويمكن جعل عنصر واحد في قائمة التشغيل شفافًا من خيار "شفاف" فيه.',
  'slides.slide.delete': 'حذف هذه الشريحة',
  'slides.slide.last_one': 'يجب أن يحتوي العرض على شريحة واحدة على الأقل',
  'slides.slide.duplicate': 'تكرار الشريحة',
  'slides.slide.too_many': 'الحد الأقصى للشرائح في العرض {max}',
  'slides.edit.add_hint': 'أضف عنصرًا من شريط الأدوات.',
  'slides.interactive.wait': 'الانتظار أثناء استخدام أحد لهذه الشريحة',
  'slides.interactive.idle': 'العودة بعد (ثوانٍ دون لمس)',
  'slides.interactive.note': 'على شاشة لمس تدعم ذلك، تبقى الشريحة ما دام أحد يلمسها، ثم تعود إلى بدايتها. حدد ما يفعله كل عنصر من "الشرط واللمس".',
  'slides.interactive.remote_note': 'مع جهاز تحكم التلفاز، تنقلك الأسهم بين العناصر التي تستجيب للمس ويفتحها زر OK. أما الانتظار أثناء الاستخدام فيتطلب شاشة لمس.',
  'slides.tap.title': 'عند اللمس',
  'slides.tap.action': 'الإجراء',

  // ---- auto ----
  'auto.f.op': 'الإجراء',

  // ---- slides ----
  'slides.tap.none': 'لا شيء',
  'slides.tap.url': 'فتح صفحة ويب',
  'slides.tap.slide': 'عرض شريحة أخرى',
  'slides.tap.back': 'العودة إلى البداية',
  'slides.tap.address': 'عنوان الويب',
  'slides.tap.note': 'تُفتح صفحة الويب فوق الشريحة مع شريط رجوع. انشر العرض لتعمل اللمسات على الشاشات.',
  'slides.tap.note_not_waiting': 'تعمل اللمسات على شاشات اللمس، لكن قائمة التشغيل قد تنتقل أثناء اللمس. حدد "تفاعلي" في علامة تبويب الشريحة لتنتظر الشريحة.',
  'slides.kind.head': 'عنوان رئيسي',

  // ---- signs ----
  'signs.field.title': 'عنوان رئيسي',

  // ---- auto ----
  'auto.f.headline': 'عنوان رئيسي',

  // ---- emergency_now ----
  'emergency_now.headline': 'عنوان رئيسي',

  // ---- slides ----
  'slides.kind.stat': 'رقم كبير',
  'slides.kind.rule': 'خط فاصل',
  'slides.kind.box': 'لوحة',

  // ---- sv ----
  'sv.panel.label': 'الشاشة نفسها',

  // ---- slides ----
  'slides.kind.countdown': 'عد تنازلي',

  // ---- designer ----
  'designer.el.countdown': 'عد تنازلي',

  // ---- signs ----
  'signs.tpl.countdown.name': 'عد تنازلي',

  // ---- mixer ----
  'mixer.gfx.countdown': 'عد تنازلي',

  // ---- slides ----
  'slides.kind.qr': 'رمز QR',
  'slides.kind.lettering': 'نص فني',
  'slides.kind.trend': "خط الاتجاه",
  'slides.trend.numbers': "الأرقام",
  'slides.trend.note': "رقمان أو أكثر، تفصل بينها فواصل. يمكن أن تأتي من حقل في مصدر بيانات.",
  'slides.trend.wave': "تموّج خفيف",
  'slides.editor.untitled_slide': 'شريحة بلا عنوان',
  'slides.editor.new_slide_text': 'شريحة جديدة',
  'slides.editor.new_deck_name': 'عرض شرائح جديد',
  'slides.editor.slide_n': 'الشريحة {n}',

  // ---- a11y ----
  'a11y.where.slide': 'الشريحة {n}',

  // ---- slides ----
  'slides.editor.create_failed': 'تعذّر إنشاء العرض',
  'slides.editor.subtitle': 'أنشئ عرض شرائح وانشره كقائمة تشغيل.',
  'slides.editor.load_failed': 'تعذّر تحميل العروض: {error}',
  'slides.editor.empty_title': 'لا توجد عروض شرائح بعد',
  'slides.editor.empty_body': 'العرض مجموعة شرائح تُنشر كقائمة تشغيل: عنوان وصورة ورقم كبير، ولكل منها حركة دخول.',
  'slides.editor.deck_meta_one': 'شريحة واحدة · المجموع {sec} ث',
  'slides.editor.deck_meta_other': '{n} شريحة · المجموع {sec} ث',
  'slides.editor.deck_meta_two': 'شريحتان · المجموع {sec} ث',
  'slides.editor.deck_meta_few': '{n} شرائح · المجموع {sec} ث',
  'slides.editor.published': 'منشور',

  // ---- creq ----
  'creq.target_live': 'منشور',

  // ---- slides ----
  'slides.editor.delete_published_confirm': "هل تريد حذف \"{name}\"؟\n\nتبقى قائمة التشغيل التي نشرها مكانها، وتواصل الشاشات عرضها.",
  'slides.editor.delete_confirm': 'هل تريد حذف "{name}"؟',
  'slides.editor.delete_failed': 'تعذّر الحذف',
  'slides.editor.duplicate_failed': 'تعذّر النسخ',
  'slides.editor.open_failed': 'تعذّر فتح العرض',
  'slides.editor.ai_bg': 'إنشاء خلفية',
  'slides.editor.ai_bg_title': 'إنشاء صورة خلفية من الوصف نفسه',
  'slides.editor.ai_layers': 'إنشاء طبقات',
  'slides.editor.ai_layers_title': 'للملصقات والعروض الترويجية: خلفية مع عناصر منفصلة لكل منها حركة دخول. يستهلك عدة عمليات توليد صور. أما لوحة النتائج أو القائمة أو الجدول أو الإحصاءات فتُرتّب كما في "إنشاء شريحة" فوق خلفية مولّدة.',
  'slides.editor.shape': 'الشكل',

  // ---- designer ----
  'designer.el.shape': 'الشكل',
  'designer.prop.shape': 'الشكل',

  // ---- creq ----
  'creq.form.aspect': 'الشكل',

  // ---- slides ----
  'slides.editor.untitled_deck': 'عرض بلا عنوان',
  'slides.editor.leave_confirm': 'هل تريد المغادرة دون حفظ؟ ستضيع تغييراتك.',
  'slides.editor.preview_new_tab': 'فتح في علامة تبويب جديدة',
  'slides.editor.add_kind': 'إضافة {kind}',
  'slides.editor.countdown_default': 'افتُتح الآن',
  'slides.editor.ph_photo': 'صورة',
  'slides.editor.ph_video': 'فيديو',
  'slides.editor.settle_late': 'يستقر عند {settle} ث، بعد استبدال هذه الشريحة عند {dwell} ث',
  'slides.editor.settle_ok': 'يستقر عند {settle} ث من {dwell} ث',
  'slides.editor.add_slide': '+ إضافة شريحة',
  'slides.editor.unsaved_lower': 'تغييرات غير محفوظة',
  'slides.editor.warn_title': 'بعض الحركات لا تكتمل',
  'slides.editor.warn_item': 'تستقر "{name}" عند {settle} ث لكنها تُستبدل عند {dwell} ث. سيبدو النص على الشاشة كأنه لا يصل أبدًا.',
  'slides.editor.large_title': 'شرائح كبيرة',
  'slides.editor.large_item': 'عدد عناصر "{name}" هو {count}. قد تتقطع الشرائح الكبيرة على المشغّلات الضعيفة، فاختبرها على أبطأ شاشة لديك.',
  'slides.editor.over_item': 'عدد عناصر "{name}" هو {count}، وهو أكثر مما يسمح به هذا الخادم ({max}). يستمر عرض النسخة المنشورة، لكن لا يمكن حفظ العرض أو نشره حتى لا يزيد العدد في هذه الشريحة عن {max}.',
  'slides.editor.conflict_title': 'غيّر شخص آخر هذا العرض',
  'slides.editor.conflict_body': 'حُفظ هذا العرض من شخص آخر (أو من علامة تبويب أخرى) بعد أن فتحته. أعد تحميله لترى نسخته (وتضيع تعديلاتك غير المحفوظة هنا)، أو استبدله بنسختك (وتضيع تغييراته).',
  'slides.editor.conflict_overwrite': 'الاستبدال بنسختي',
  'slides.editor.conflict_reload': 'تحميل النسخة الأخرى',
  'slides.editor.conflict_reloaded': 'تم تحميل أحدث نسخة من العرض.',
  'slides.editor.save_failed': 'تعذّر الحفظ',
  'slides.editor.published_toast_one': 'نُشرت شريحة واحدة في قائمة تشغيل',
  'slides.editor.published_toast_other': 'نُشرت {n} شريحة في قائمة تشغيل',
  'slides.editor.published_toast_two': 'نُشرت شريحتان في قائمة تشغيل',
  'slides.editor.published_toast_few': 'نُشرت {n} شرائح في قائمة تشغيل',
  'slides.editor.publish_failed': 'تعذّر النشر',
  'slides.editor.ai_bg_need_prompt': 'صف الخلفية أولًا.',
  'slides.editor.add_slide_first': 'أضف شريحة أولًا.',
  'slides.editor.ai_bg_working': 'جارٍ إنشاء الخلفية. قد يستغرق ذلك دقيقة.',
  'slides.editor.ai_no_image': 'لم تصل أي صورة',
  'slides.editor.ai_slide_gone': 'لم تعد تلك الشريحة موجودة، لذا لم يتغير شيء.',
  'slides.editor.ai_bg_done_credits': 'تم تطبيق الخلفية. الرصيد المستخدم {spent}، والمتبقي {balance}.',
  'slides.editor.ai_bg_done': 'تم تطبيق الخلفية.',
  'slides.editor.ai_layers_need_prompt': 'صف المشهد أولًا.',
  'slides.editor.ai_layers_confirm': "هل تريد إنشاء شريحة متعددة الطبقات؟\n\nسيُنشأ عدد من الصور ({n}) عبر خدمة الصور لديك (خلفية وصورة لكل عنصر)، وتحل محل الشريحة الحالية.",
  'slides.editor.ai_layers_working': 'جارٍ إنشاء الصور ({n}) وقص العناصر منها. يستغرق ذلك بضع دقائق.',
  'slides.editor.ai_nothing': 'لم تصل أي نتيجة',
  'slides.editor.ai_layers_built': 'تم إنشاء الطبقات ({n}).',
  'slides.editor.ai_layers_built_some': 'تم إنشاء {n} من {total} من الطبقات.',
  'slides.aspect.landscape': 'أفقي {ratio}',
  'slides.aspect.portrait': 'عمودي {ratio}',
  'slides.aspect.landscape_tablet': 'أفقي {ratio} (جهاز لوحي)',
  'slides.aspect.portrait_tablet': 'عمودي {ratio} (جهاز لوحي)',
  'slides.aspect.square': 'مربع {ratio}',
  'slides.aspect.ultrawide': 'عريض جدًا {ratio}',
  'slides.aspect.epaper': 'ورق إلكتروني {ratio}',
  'slides.aspect.banner_ticker': 'شريط {ratio} (LED / شريط أخبار)',
  'slides.aspect.tower_column': 'برج {ratio} (LED / عمود)',
  'slides.aspect.banner_matrix': 'شريط {ratio} (شريط أو مصفوفة LED)',
  'slides.aspect.tower_led_column': 'برج {ratio} (عمود LED)',
  'slides.aspect.banner_strip': 'شريط {ratio} (شريط LED)',
  'slides.ai.not_set_up': 'لم يُضبط الذكاء الاصطناعي لمساحة العمل هذه بعد، لذا فإن "صف الشريحة" وأزرار الإنشاء متوقفة.',

  // ---- settings ----
  'settings.platform_moved_title': 'المستخدمون وإدارة المنصة',
  'settings.platform_moved_desc': 'إدارة كل حسابات هذا الخادم والمؤسسات والخطط وأدوات النظام أصبحت في قسم "المنصة" في الشريط الجانبي.',
  'settings.platform_moved_users': 'إدارة المستخدمين',
  'settings.platform_moved_overview': 'نظرة عامة على المنصة',

  // ---- platform ----
  'platform.overview.title': 'نظرة عامة على المنصة',

  // ---- settings ----
  'settings.sessions_title': 'الأجهزة المسجَّل الدخول منها',
  'settings.sessions_desc': 'هل سجّلت الدخول من كمبيوتر لم تعد تستخدمه؟ سجّل الخروج من كل مكان عدا هذا. يحدث ذلك تلقائيًا عند تغيير كلمة المرور أو إعدادات التحقق بخطوتين.',
  'settings.sessions_revoke': 'تسجيل الخروج من كل مكان آخر',
  'settings.sessions_revoked': 'تم تسجيل الخروج من كل المتصفحات والأجهزة الأخرى.',
  'settings.subtitle': 'إعدادات الخادم ومعلومات التثبيت',
  'settings.account': 'الحساب',

  // ---- social ----
  'social.src_account': 'الحساب',

  // ---- platform ----
  'platform.att.col_account': 'الحساب',
  'platform.cleanup.col_account': 'الحساب',

  // ---- settings ----
  'settings.save_profile': 'حفظ الملف الشخصي',
  'settings.email_alerts': 'أرسل إليّ بريدًا عند انقطاع اتصال الأجهزة',
  'settings.change_password': 'تغيير كلمة المرور',
  'settings.signin_method': 'طريقة تسجيل الدخول',
  'settings.signin_password_now': 'يسجّل هذا الحساب الدخول بكلمة مرور. يمكنك ربطه بمزوّد تسجيل دخول موحّد بدلًا منها.',
  'settings.signin_password_only': 'يسجّل هذا الحساب الدخول بكلمة مرور. لا يوجد مزوّد تسجيل دخول موحّد مضبوط على هذا الخادم.',
  'settings.signin_link': 'ربط {provider}',
  'settings.signin_link_warning': "أنت تربط هذا الحساب بـ {provider}.\n\nستُحذف كلمة مرورك المحلية، وتسجّل الدخول بعد ذلك عبر {provider} فقط.\n\nللعودة إلى كلمة المرور لاحقًا، ألغِ ربط {provider} وعيّن كلمة جديدة.",
  'settings.signin_linked': 'يسجّل هذا الحساب الدخول عبر {provider}، وليست له كلمة مرور.',
  'settings.signin_unlink': 'إلغاء ربط {provider}',
  'settings.signin_unlink_desc': 'عيّن كلمة مرور لتسجيل الدخول بها. تسري فورًا ويُلغى ربط {provider} في الخطوة نفسها.',
  'settings.signin_unlink_confirm': 'تعيين كلمة المرور وإلغاء الربط',
  'settings.signin_unlinked_toast': 'تم إلغاء الربط. تسجّل الدخول الآن بكلمة مرورك.',
  'settings.passwords_dont_match': 'كلمتا المرور غير متطابقتين',
  'settings.signin_linked_toast': 'تم الربط. تسجّل الدخول الآن عبر {provider}، وأُزيلت كلمة مرورك.',
  'settings.signin_err_link_email_mismatch': 'حساب المزوّد هذا يستخدم بريدًا إلكترونيًا مختلفًا عن هذا الحساب. سجّل الدخول لدى المزوّد بالبريد نفسه وحاول من جديد.',
  'settings.signin_err_link_already_used': 'حساب المزوّد هذا مرتبط بالفعل بحساب آخر في {brandName}.',
  'settings.signin_err_not_linkable': 'لا يمكن ربط الحساب إلا بالمزوّدين المضبوطين على هذا الخادم.',
  'settings.signin_err_no_email': 'لم يرسل المزوّد عنوان بريد إلكتروني، لذا تعذّر ربط الحساب.',
  'settings.signin_err_email_unverified': 'لم يؤكد المزوّد أن عنوان البريد الإلكتروني موثّق.',
  'settings.signin_err_verification_failed': 'تعذّر التحقق من تسجيل الدخول. لم يتغير شيء.',
  'settings.signin_err_provider_unavailable': 'تعذّر الوصول إلى المزوّد. لم يتغير شيء.',
  'settings.signin_err_provider_refused': 'رفض المزوّد الطلب. لم يتغير شيء.',
  'settings.signin_err_unknown_provider': 'هذا المزوّد غير مضبوط على هذا الخادم.',
  'settings.signin_err_expired': 'استغرق ذلك وقتًا طويلًا. ابدأ الربط من جديد.',
  'settings.signin_err_bad_state': 'لم تطابق الاستجابة الطلب. ابدأ الربط من جديد.',
  'settings.signin_err_no_code': 'لم يُعِد المزوّد رمز تفويض. ابدأ الربط من جديد.',
  'settings.signin_err_server_error': 'حدث خطأ. لم يتغير شيء.',
  'settings.password_min_8': 'يجب ألا تقل عن 8 أحرف.',
  'settings.current_password': 'كلمة المرور الحالية',
  'settings.new_password': 'كلمة المرور الجديدة',
  'settings.confirm_new_password': 'تأكيد كلمة المرور الجديدة',
  'settings.sso_note': 'تسجّل الدخول عبر {provider}. غيّر كلمة مرورك من هناك.',
  'settings.2fa_title': 'التحقق بخطوتين',
  'settings.2fa_desc': 'أضف رمزًا لمرة واحدة من تطبيق مصادقة إلى تسجيل الدخول بكلمة المرور.',
  'settings.2fa_sso_note': 'يتولى مزوّد الهوية لديك ({provider}) التحقق بخطوتين.',
  'settings.2fa_status_off': 'غير مفعّل',
  'settings.2fa_enable': 'تفعيل التحقق بخطوتين',
  'settings.2fa_reauth_prompt': 'أكّد أنه أنت: أدخل كلمة مرورك الحالية لتفعيل التحقق بخطوتين.',
  'settings.2fa_continue': 'متابعة',

  // ---- creq ----
  'creq.pub.continue': 'متابعة',

  // ---- imp ----
  'imp.interrupted.go': 'متابعة',

  // ---- migrate ----
  'migrate.guide.continue': 'متابعة',

  // ---- settings ----
  'settings.reauth_needed': 'حفاظًا على أمانك، سجّل الدخول من جديد أولًا، ثم حاول خلال {minutes} من الدقائق.',
  'settings.2fa_disable': 'تعطيل',

  // ---- sso ----
  'sso.disable': 'تعطيل',

  // ---- admin ----
  'admin.plugins.disable': 'تعطيل',

  // ---- settings ----
  'settings.2fa_recovery_remaining': 'رموز الاسترداد المتبقية: {n}',
  'settings.2fa_recovery_regenerate': 'إنشاء رموز استرداد جديدة',
  'settings.2fa_setup_scan': 'امسح رمز QR هذا بتطبيق المصادقة (Google Authenticator أو 1Password أو Authy…).',
  'settings.2fa_setup_manual': 'لا يمكنك المسح؟ أدخل هذا المفتاح يدويًا:',
  'settings.2fa_setup_confirm': 'ثم أدخل الرمز المكوّن من 6 أرقام للتأكيد:',
  'settings.2fa_verify_enable': 'تحقق وتفعيل',
  'settings.2fa_code_placeholder': '123456',
  'settings.2fa_code_required': 'أدخل الرمز المكوّن من 6 أرقام من التطبيق.',
  'settings.2fa_enabled_toast': 'تم تفعيل التحقق بخطوتين.',
  'settings.2fa_disabled_toast': 'تم تعطيل التحقق بخطوتين.',
  'settings.2fa_recovery_title': 'احفظ رموز الاسترداد',
  'settings.2fa_recovery_warning': 'احفظها في مكان آمن. يعمل كل رمز مرة واحدة، ولن تظهر مرة أخرى. استخدم أحدها لتسجيل الدخول إذا فقدت تطبيق المصادقة.',
  'settings.2fa_recovery_download': 'تنزيل',

  // ---- corp ----
  'corp.em.download': 'تنزيل',

  // ---- trust ----
  'trust.exp.download': 'تنزيل',

  // ---- ai_guide ----
  'ai_guide.download': 'تنزيل',

  // ---- mixer ----
  'mixer.rec_download': 'تنزيل',

  // ---- settings ----
  'settings.2fa_recovery_done': 'حفظتها',
  'settings.2fa_disable_prompt': 'أدخل رمزًا حاليًا (أو رمز استرداد) لإيقاف التحقق بخطوتين:',
  'settings.2fa_disable_confirm': 'تأكيد التعطيل',
  'settings.2fa_regen_prompt': 'أدخل رمزًا حاليًا لإنشاء مجموعة جديدة. تتوقف الرموز القديمة عن العمل فورًا:',
  'settings.2fa_regen_confirm': 'إنشاء من جديد',
  'settings.license': 'الترخيص',
  'settings.license_mit': 'رخصة MIT، تشمل كل الميزات.',
  'settings.platform_admin_link': 'أدوات إدارة المنصة في',
  'settings.platform_admin_page_suffix': '.',
  'settings.user_management': 'إدارة المستخدمين',
  'settings.loading_users': 'جارٍ تحميل المستخدمين...',
  'settings.white_label': 'العلامة التجارية الخاصة',
  'settings.white_label_desc': 'خصّص مظهر لوحة التحكم والمشغّل لعملائك.',
  'settings.brand_name': 'اسم العلامة',
  'settings.logo_url': 'رابط الشعار',

  // ---- kiosk ----
  'kiosk.logo_url': 'رابط الشعار',

  // ---- admin ----
  'admin.branding.logo_url': 'رابط الشعار',

  // ---- settings ----
  'settings.primary_color': 'اللون الأساسي',
  'settings.bg_color': 'لون الخلفية',
  'settings.custom_domain': 'النطاق الخاص',
  'settings.favicon_url': 'رابط أيقونة الموقع',

  // ---- admin ----
  'admin.branding.favicon_url': 'رابط أيقونة الموقع',

  // ---- settings ----
  'settings.custom_css': 'CSS مخصص (اختياري)',
  'settings.hide_branding': 'إخفاء علامة المنصة',
  'settings.save_branding': 'حفظ العلامة التجارية',
  'settings.white_label_enterprise_only': 'تتوفر العلامة التجارية الخاصة في خطة Enterprise',
  'settings.view_plans': 'عرض الخطط',
  'settings.server_info': 'معلومات الخادم',
  'settings.server_url': 'عنوان الخادم',

  // ---- sso ----
  'sso.f_ldap_url': 'عنوان الخادم',

  // ---- settings ----
  'settings.api_endpoint': 'عنوان API',
  'settings.server_url_hint': 'استخدم هذا العنوان عند إعداد تطبيق Android',
  'settings.setup_guide': 'دليل الإعداد',
  'settings.setup_step_1': 'ثبّت ملف APK الخاص بـ ScreenTinker على التلفاز يدويًا',
  'settings.setup_step_2_prefix': 'افتح التطبيق وأدخل عنوان الخادم هذا:',
  'settings.setup_step_3': 'يعرض التطبيق رمز إقران من 6 أرقام',
  'settings.setup_step_4': 'انقر على "إضافة شاشة" في لوحة التحكم وأدخل رمز الإقران',
  'settings.setup_step_5': 'ارفع المحتوى في مكتبة المحتوى',
  'settings.setup_step_6': 'أضف المحتوى إلى قائمة تشغيل الشاشة',
  'settings.your_data': 'بياناتك',
  'settings.your_data_desc': '"تصدير بياناتي" ينزّل ما أنشأته أنت في كل مساحة عمل تنتمي إليها (الشاشات والمحتوى وقوائم التشغيل والتخطيطات والجداول والجدران وعروض الشرائح). و"استيراد البيانات" يضيف محتويات ملف إلى مساحة العمل الحالية. استخدمهما للانتقال بين الخوادم السحابية والخاصة.',
  'settings.export_workspace': 'تصدير مساحة العمل هذه',
  'settings.export_workspace_hint': 'كل ما في مساحة العمل هذه، أيًا كان من أنشأه، في ملف واحد يقرؤه "استيراد البيانات".',
  'settings.export_workspace_desc': 'لنقل مساحة العمل "{name}" كاملة (بما فيها ما أنشأه الأعضاء الآخرون)، استخدم "تصدير مساحة العمل هذه".',
  'settings.export_my_data': 'تصدير بياناتي',
  'settings.include_media_zip': 'تضمين ملفات الوسائط (ZIP)',
  'settings.import_data': 'استيراد البيانات',
  'settings.about': 'حول',
  'settings.about_tagline': 'نظام لإدارة اللافتات الرقمية.',
  'settings.third_party_licenses': 'تراخيص الجهات الأخرى',
  'settings.import.reading_file': 'جارٍ قراءة الملف...',
  'settings.import.zip_detected': 'ملف تصدير ZIP: <strong>{name}</strong> ({size} ميجابايت)<br>يحتوي على البيانات وملفات الوسائط.',
  'settings.import.confirm': 'تأكيد الاستيراد',
  'settings.import.invalid_file': 'ملف غير صالح. يجب أن يكون ملف JSON أو ZIP مصدَّرًا من {brandName}.',
  'settings.import.summary_devices': 'الأجهزة {n}',
  'settings.import.summary_content': 'عناصر المحتوى {n}',
  'settings.import.summary_widgets': 'الأدوات {n}',
  'settings.import.summary_layouts': 'التخطيطات {n}',
  'settings.import.summary_schedules': 'المواعيد {n}',
  'settings.import.summary_walls': 'جدران الفيديو {n}',
  'settings.import.summary_kiosk': 'صفحات الكشك {n}',
  'settings.import.found_summary': 'المحتويات: {summary}.<br>من: {email} (صُدّر في {date})',
  'settings.import.empty_export': 'ملف تصدير فارغ',
  'settings.import.uploading_zip': 'جارٍ الرفع والاستيراد... قد يستغرق ذلك بعض الوقت للملفات الكبيرة.',
  'settings.import.importing': 'جارٍ الاستيراد...',
  'settings.import.complete': 'اكتمل الاستيراد: {imported}.',
  'settings.import.pairing_codes_title': 'شاشات مستوردة بانتظار مشغّل:',
  'settings.import.pairing_codes_hint': 'شغّل مشغّلًا لكل منها. في صفحة الشاشات اختر "إضافة شاشة"، وأدخل الرمز الذي يعرضه المشغّل، ثم اختر الشاشة المستوردة ضمن "تحلّ محل" (أو استخدم "إقران مشغّل" من بطاقة الشاشة المنتظرة). تنتقل إلى المشغّل الجديد قائمة تشغيلها وموضعها في جدار الفيديو ومجموعاتها وجداولها.',
  'settings.import.failed': 'فشل الاستيراد',
  'settings.import.failed_with_error': 'فشل الاستيراد: {error}',
  'settings.import.read_failed': 'تعذّرت قراءة الملف: {error}',
  'settings.toast.support_token_generated': 'تم إنشاء رمز الدعم (صالح {hours} س)',
  'settings.toast.import_success': 'تم استيراد البيانات بنجاح',
  'settings.toast.name_required': 'لا يمكن ترك الاسم فارغًا',
  'settings.toast.profile_saved': 'تم حفظ الملف الشخصي',
  'settings.toast.current_password_required': 'أدخل كلمة مرورك الحالية',
  'settings.toast.new_password_min_8': 'يجب ألا تقل كلمة المرور الجديدة عن 8 أحرف',
  'settings.toast.passwords_dont_match': 'كلمتا المرور الجديدتان غير متطابقتين',
  'settings.toast.password_changed': 'تم تغيير كلمة المرور',
  'settings.toast.branding_saved': 'تم حفظ العلامة التجارية',
  'settings.toast.branding_save_failed': 'لم تُحفظ العلامة التجارية',
  'settings.platform_admin_only': 'لا يمكن تغيير هذا إلا لمسؤول المنصة',
  'settings.toast.preview_applied': 'تم تطبيق المعاينة (حدّث الصفحة لإلغائها)',
  'settings.toast.plan_updated': 'تم تحديث الخطة',

  // ---- admin ----
  'admin.toast.plan_updated': 'تم تحديث الخطة',

  // ---- settings ----
  'settings.toast.user_removed': 'تمت إزالة المستخدم',

  // ---- admin ----
  'admin.toast.user_removed': 'تمت إزالة المستخدم',

  // ---- settings ----
  'settings.user.col_user': 'المستخدم',

  // ---- admin ----
  'admin.col.user': 'المستخدم',
  'admin.role.user': 'مستخدم',

  // ---- settings ----
  'settings.user.col_auth': 'المصادقة',

  // ---- admin ----
  'admin.col.auth': 'المصادقة',

  // ---- settings ----
  'settings.user.col_role': 'الدور',

  // ---- members ----
  'members.col.role': 'الدور',
  'members.modal.role_label': 'الدور',

  // ---- admin ----
  'admin.col.role': 'الدور',

  // ---- settings ----
  'settings.user.col_plan': 'الخطة',

  // ---- admin ----
  'admin.col.plan': 'الخطة',

  // ---- settings ----
  'settings.user.you': 'أنت',
  'settings.user.confirm': 'تأكيد؟',

  // ---- admin ----
  'admin.confirm': 'تأكيد؟',

  // ---- settings ----
  'settings.user.count_one': 'مستخدم واحد مسجَّل',
  'settings.user.count_other': '{n} مستخدم مسجَّل',
  'settings.user.count_two': 'مستخدمان مسجَّلان',
  'settings.user.count_few': '{n} مستخدمين مسجَّلين',
  'settings.user.count_many': '{n} مستخدمًا مسجَّلًا',
  'settings.user.reset_password': 'إعادة تعيين كلمة المرور',

  // ---- admin ----
  'admin.reset_password': 'إعادة تعيين كلمة المرور',

  // ---- settings ----
  'settings.user.prompt_reset_password': 'أدخل كلمة مرور جديدة لـ {email} (‏8 أحرف على الأقل):',

  // ---- admin ----
  'admin.prompt_reset_password': 'أدخل كلمة مرور جديدة لـ {email} (‏8 أحرف على الأقل):',

  // ---- settings ----
  'settings.toast.password_reset_for_user': 'تمت إعادة تعيين كلمة المرور',

  // ---- admin ----
  'admin.toast.password_reset': 'تمت إعادة تعيين كلمة المرور',

  // ---- settings ----
  'settings.live_field.title': 'تحديث الحقول المباشر',
  'settings.live_field.desc': 'عند تغيّر حقل من مصدر بيانات، يُحدَّث ذلك الحقل فقط على الشاشة بدلًا من إعادة تحميل الشريحة كلها. تغييرات القوائم والجداول والتخطيط تعيد التحميل كالمعتاد. متوقف افتراضيًا خلال الفترة التجريبية.',
  'settings.live_field.enabled': 'تم تفعيل تحديث الحقول المباشر',
  'settings.live_field.disabled': 'تم إيقاف تحديث الحقول المباشر',
  'settings.beta': '(تجريبي)',
  'settings.documents': 'المستندات',
  'settings.pdf_res.title': 'دقة استيراد PDF',
  'settings.pdf_res.desc': 'أطول ضلع تُحوَّل إليه كل صفحة PDF عند الاستيراد، بالبكسل. القيمة الأعلى أوضح على الشاشات الكبيرة لكنها تستهلك ذاكرة أكثر وأبطأ على المشغّلات الضعيفة مثل Raspberry Pi. تسري على عمليات الاستيراد الجديدة.',
  'settings.pdf_res.updated': 'تم تحديث دقة استيراد PDF',
  'settings.security': 'الأمان',

  // ---- os_updates ----
  'os_updates.col.security': 'الأمان',

  // ---- wifi ----
  'wifi.security': 'الأمان',

  // ---- settings ----
  'settings.sandbox.title': 'عزل الأدوات (sandbox)',
  'settings.sandbox.desc': 'إبقاء كود الأدوات معزولًا دون أي أصل (null origin). إيقاف العزل يسمح لكود الأدوات بالعمل بصلاحيات الموقع نفسه.',
  'settings.sandbox.disabled': 'العزل متوقف',
  'settings.sandbox.enabled': 'العزل مفعّل',
  'settings.sandbox.disabled_toast': 'تم إيقاف عزل الأدوات',
  'settings.sandbox.enabled_toast': 'تم تفعيل عزل الأدوات',
  'settings.sandbox.modal_title': 'إيقاف عزل الأدوات في هذه المؤسسة',
  'settings.sandbox.modal_warning': "يعمل كود HTML في الأدوات حاليًا داخل بيئة معزولة دون أي أصل (null origin)، أي أنه لا يستطيع قراءة جلستك أو ملفات الارتباط أو أي شيء آخر يحفظه ScreenTinker في هذا المتصفح.\n\nإيقاف العزل يعيد تفعيل allow-same-origin، فيعمل كود الأدوات بصلاحيات ScreenTinker نفسه. سيستطيع أي سكربت في أي أداة في هذه المؤسسة:\n\n  - قراءة رمز الجهاز لكل شاشة تعرض الأداة، والتصرف باسم تلك الشاشة أمام API الخاص بـ ScreenTinker\n  - قراءة رمز جلسة أي مستخدم مسجَّل الدخول يفتح شاشة في متصفحه\n  - استدعاء API الخاص بـ ScreenTinker باسم ذلك المستخدم، بما في ذلك إجراءات المسؤول\n  - قراءة محتوى كل الشاشات الأخرى في هذه المؤسسة وتعديله\n  - تسريب كل ما سبق بصمت إلى أي خادم يريده\n\nلا تتأثر المعاينة في محرر الأدوات: فهي تعمل داخل لوحة التحكم حيث توجد جلستك، لذا تبقى معزولة مهما كان هذا الإعداد. وقد تتصرف الأداة في المعاينة بشكل مختلف عن تصرفها على الشاشة.\n\nولأن الأدوات تحتاج أيضًا إلى allow-scripts لتعمل، تستطيع أي أداة إزالة عزلها بالكامل بعد منحها صلاحيات الموقع. لا تبقى أي حماية جزئية بعد ذلك.\n\nلا تفعّل هذا إلا إذا كان كود كل أداة في هذه المؤسسة من كتابتك، أو من جهة تأتمنها على كلمة مرور المسؤول. يكفي اختراق محتوى مضمّن واحد أو شبكة CDN أو وسم إعلاني من جهة أخرى.\n\nيسري هذا الإعداد على كل الأدوات في هذه المؤسسة، ولا يمكن تخصيصه لكل شاشة.",
  'settings.sandbox.type_phrase': 'اكتب العبارة أدناه للتأكيد:',
  'settings.sandbox.disable_btn': 'إيقاف العزل',
  'settings.telemetry.title': 'إحصاءات التثبيت',

  // ---- trust ----
  'trust.int.telemetry': 'إحصاءات التثبيت',
  'trust.tel.title': 'إحصاءات التثبيت',
  'trust.feature.telemetry': 'إحصاءات التثبيت',

  // ---- settings ----
  'settings.telemetry.unavailable': 'غير متاح.',
  'settings.telemetry.last_sent': 'آخر إرسال {when}.',
  'settings.telemetry.nothing_sent': 'لم يُرسل شيء بعد.',
  'settings.telemetry.why_network': 'رُفض الاتصال أو تعذّر العثور على العنوان',
  'settings.telemetry.why_timeout': 'انتهت مهلة الاتصال',
  'settings.telemetry.why_replied': 'رد الخادم {reason}',
  'settings.telemetry.intro': 'لا يستطيع ScreenTinker معرفة مدى انتشاره، لأن معظم التثبيتات خاصة بطبيعتها. المشاركة تتيح لنا ذكر عدد الشاشات العاملة، لا أكثر.',
  'settings.telemetry.share': 'مشاركة إحصاءات التثبيت',
  'settings.telemetry.payload': 'كل ما سيُرسل، كاملًا:',
  'settings.telemetry.sent_to': 'يُرسل مرة يوميًا إلى',
  'settings.telemetry.sent_to_when_on': 'عند التفعيل يُرسل مرة يوميًا إلى',
  'settings.telemetry.firewall': 'إذا كانت اتصالات هذا الخادم الصادرة مقيّدة، فيجب السماح بهذا العنوان وإلا لن تصل التقارير.',
  'settings.telemetry.extra_1': 'تُرسل نسخة ثانية أيضًا إلى خادم التجميع الخاص بك على',
  'settings.telemetry.extra_2': 'المضبوط على هذا الخادم عبر',
  'settings.telemetry.extra_3': 'وهذا إضافة إلى ما سبق وليس بديلًا عنه. أوقف الخيار إذا أردت إحصاءاتك الخاصة دون مشاركتها.',
  'settings.telemetry.failed': 'لم تنجح آخر محاولة ({when}): {why}. تأكد من السماح باتصالات HTTPS الصادرة إلى ذلك العنوان.',
  'settings.telemetry.privacy': 'لا أسماء ولا عناوين ولا محتوى ولا بيانات مستخدمين. المعرّف عشوائي، ويميّز التثبيت فقط حتى لا تُحسب التقارير المتكررة مرتين.',
  'settings.telemetry.off_toast': 'إحصاءات التثبيت متوقفة',
  'settings.telemetry.shared_toast': 'تمت المشاركة. شكرًا لك!',
  'settings.telemetry.first_failed_toast': 'تم الحفظ، لكن التقرير الأول لم يصل. انظر أدناه.',
  'settings.credits.title': 'رصيد الذكاء الاصطناعي',
  'settings.credits.paid': 'تم استلام الدفعة. يظهر الرصيد فور تأكيد Stripe (خلال ثوانٍ عادة). حدّث الصفحة إذا لم يظهر.',
  'settings.credits.cancelled': 'أُلغي الشراء، ولم يُخصم شيء.',
  'settings.credits.buy': 'شراء {credits} من الرصيد · {price}',
  'settings.credits.no_checkout': 'الشراء عبر الإنترنت غير مضبوط على هذا الخادم. تواصل مع المسؤول لإضافة رصيد.',
  'settings.credits.ask_admin': 'يمكن لمسؤول المؤسسة شراء المزيد من الرصيد.',
  'settings.credits.desc': 'توليد الصور على خوادم ScreenTinker. تختار النموذج لكل صورة وتدفع ضعف تكلفته لدى المزوّد (وحدة الرصيد = 0.01 دولار). يشمل كل شهر رصيدًا بقيمة 10% من فاتورة شاشاتك، وينتهي الرصيد المشمول بنهاية الشهر، أما المشترى فلا ينتهي أبدًا. استخدام خدمة الذكاء الاصطناعي الخاصة بك لا يستهلك رصيدًا.',
  'settings.credits.balance': 'الرصيد',
  'settings.credits.included': 'المتبقي من الرصيد المشمول ({period})',
  'settings.credits.of': 'من {n}',
  'settings.credits.purchased': 'المتبقي من الرصيد المشترى',
  'settings.credits.usage': 'استخدام هذا الشهر',
  'settings.credits.col_credits': 'الرصيد',
  'settings.credits.col_cost': 'التكلفة',

  // ---- ai_guide ----
  'ai_guide.cost': 'التكلفة',

  // ---- settings ----
  'settings.credits.none': 'لم تُولَّد صور على خوادمنا هذا الشهر بعد.',
  'settings.credits.rate_card_stale': 'لمسؤول المنصة: آخر تحقق من جدول الأسعار {date} (قبل {days} من الأيام). راجع أسعار المزوّدين وحدّث config/ai-rate-card.js.',
  'settings.credits.rate_card': 'لمسؤول المنصة: آخر تحقق من جدول الأسعار {date} (قبل {days} من الأيام).',
  'settings.save_setting_failed': 'تعذّر حفظ هذا الإعداد',
  'settings.no_active_workspace': 'لا توجد مساحة عمل نشطة',
  'settings.account_only_subtitle': 'حسابك أنت: كلمة المرور وتسجيل الدخول واللغة والمظهر. يدير المسؤول إعدادات مساحة العمل.',

  // ---- members ----
  'members.tab.workspace': 'مساحة العمل هذه · {name}',
  'members.tab.org': 'المؤسسة كلها · {name}',
  'members.role.org_member': 'عضو في المؤسسة',
  'members.org.people_one': 'شخص واحد في {org}،',
  'members.org.people_other': '{n} شخص في {org}،',
  'members.org.people_two': 'شخصان في {org}،',
  'members.org.people_few': '{n} أشخاص في {org}،',
  'members.org.people_many': '{n} شخصًا في {org}،',
  'members.org.across_one': 'في مساحة عمل واحدة.',
  'members.org.across_other': 'في {n} مساحة عمل.',
  'members.org.across_two': 'في مساحتي عمل.',
  'members.org.across_few': 'في {n} مساحات عمل.',
  'members.org.intro_rule': 'يصل مالكو المؤسسة ومسؤولوها إلى كل مساحات العمل، ويصل الآخرون إلى المذكورة أمامهم فقط.',
  'members.org.search': 'البحث عن أشخاص أو مساحات عمل…',
  'members.org.col_person': 'الشخص',
  'members.org.col_org_role': 'الدور في المؤسسة',
  'members.org.col_access': 'الوصول إلى مساحات العمل',
  'members.org.no_org_role': 'عضو في مساحة عمل',
  'members.org.all_workspaces_one': 'مساحة العمل الوحيدة',
  'members.org.all_workspaces_other': 'كل مساحات العمل ({n})',
  'members.org.all_workspaces_two': 'مساحتا العمل كلتاهما',
  'members.title': 'أعضاء مساحة العمل',
  'members.loading': 'جارٍ التحميل...',
  'members.section.direct': 'الأعضاء',
  'members.section.via_org': 'الوصول عبر المؤسسة',
  'members.section.pending': 'الدعوات المعلّقة',
  'members.col.email': 'البريد الإلكتروني',
  'members.modal.email_label': 'البريد الإلكتروني',

  // ---- alerts ----
  'alerts.kind.email': 'البريد الإلكتروني',

  // ---- trust ----
  'trust.int.email': 'البريد الإلكتروني',
  'trust.feature.email': 'البريد الإلكتروني',

  // ---- members ----
  'members.col.joined': 'تاريخ الانضمام',

  // ---- servers ----
  'servers.joined': 'تاريخ الانضمام',

  // ---- members ----
  'members.role.workspace_editor': 'محرر',

  // ---- team ----
  'team.role_editor': 'محرر',

  // ---- imp ----
  'imp.role.workspace_editor': 'محرر',

  // ---- members ----
  'members.role.workspace_viewer': 'مشاهد',

  // ---- team ----
  'team.role_viewer': 'مشاهد',

  // ---- imp ----
  'imp.role.workspace_viewer': 'مشاهد',

  // ---- members ----
  'members.role.org_owner': 'مالك المؤسسة',
  'members.role.org_admin': 'مسؤول المؤسسة',
  'members.via_org_label': 'عبر المؤسسة',
  'members.invited_label': 'تاريخ الدعوة',
  'members.invited_by': 'دعاه {email}',
  'members.expires_in': 'تنتهي {when}',
  'members.empty.members': 'لا يوجد أعضاء مباشرون بعد.',
  'members.empty.invites': 'لا توجد دعوات معلّقة.',
  'members.load_error': 'تعذّر تحميل الأعضاء: {error}',
  'members.workspace_not_found': 'مساحة العمل غير موجودة أو لا يمكنك الوصول إليها.',
  'members.modal.invite_title': 'دعوة إلى {workspace}',
  'members.modal.email_placeholder': 'user@example.com',
  'members.modal.sending': 'جارٍ الإرسال...',
  'members.modal.add_user_title': 'إضافة مستخدم إلى {workspace}',
  'members.modal.add_user_title_generic': 'إضافة مستخدم',
  'members.button.add_user': 'إضافة مستخدم',

  // ---- admin ----
  'admin.add_user': 'إضافة مستخدم',

  // ---- members ----
  'members.modal.workspace_label': 'المؤسسة / مساحة العمل',
  'members.modal.workspace_filter_placeholder': 'تصفية مساحات العمل…',

  // ---- manage_ws ----
  'manage_ws.filter': 'تصفية مساحات العمل…',

  // ---- members ----
  'members.modal.workspace_placeholder': 'اختر مساحة عمل…',

  // ---- manage_ws ----
  'manage_ws.pick': 'اختر مساحة عمل…',

  // ---- members ----
  'members.modal.workspace_loading': 'جارٍ تحميل مساحات العمل…',
  'members.modal.workspace_none': 'لا توجد مساحات عمل متاحة',
  'members.modal.workspace_load_error': 'تعذّر تحميل مساحات العمل',
  'members.modal.workspace_required': 'اختر مساحة عمل.',
  'members.modal.name_placeholder': 'الاسم الكامل (اختياري)',
  'members.modal.password_label': 'كلمة المرور',

  // ---- data_sources ----
  'data_sources.password': 'كلمة المرور',

  // ---- signs ----
  'signs.field.password': 'كلمة المرور',
  'signs.sample.wifi.password_label': 'كلمة المرور',

  // ---- wifi ----
  'wifi.password': 'كلمة المرور',

  // ---- migrate ----
  'migrate.field.password': 'كلمة المرور',

  // ---- onvif ----
  'onvif.password_label': 'كلمة المرور',

  // ---- members ----
  'members.modal.password_placeholder': 'عيّن كلمة مرور',
  'members.modal.must_change_label': 'طلب تغيير كلمة المرور عند أول تسجيل دخول',
  'members.modal.password_by_email': 'سيصله بريد فيه رابط لتعيين كلمة مروره بنفسه.',
  'members.modal.create': 'إنشاء المستخدم',
  'members.modal.creating': 'جارٍ الإنشاء...',
  'members.button.invite': 'دعوة عضو',
  'members.button.remove': 'إزالة العضو',
  'members.confirm.remove_member': 'هل تريد إزالة {name} من مساحة العمل هذه؟',
  'members.confirm.cancel_invite': 'هل تريد إلغاء دعوة {email}؟',
  'members.error.rate_limit': 'بلغت الحد المسموح من الدعوات. حاول لاحقًا.',
  'members.error.invite_exists': 'توجد دعوة معلّقة لهذا البريد بالفعل.',
  'members.error.last_admin_demote': 'لا يمكن تغيير الدور، فهذا المستخدم هو المسؤول الوحيد.',
  'members.error.last_admin_remove': 'لا يمكن إزالة آخر مسؤول.',
  'members.error.already_member': 'هذا المستخدم عضو في مساحة العمل هذه بالفعل.',
  'members.error.invalid_email': 'أدخل عنوان بريد إلكتروني صالحًا.',

  // ---- creq ----
  'creq.pub.err_email': 'أدخل عنوان بريد إلكتروني صالحًا.',

  // ---- members ----
  'members.error.org_owner_remove': 'لا يمكن إزالة مالك المؤسسة.',
  'members.error.email_send_failed': 'تعذّر إرسال البريد. حاول من جديد.',
  'members.error.user_exists': 'يوجد مستخدم بهذا البريد بالفعل.',
  'members.error.password_min_8': 'يجب ألا تقل كلمة المرور عن 8 أحرف.',
  'members.error.mutation_generic': 'فشل الإجراء: {error}',
  'members.success.invite_sent': 'أُرسلت الدعوة إلى {email}',
  'members.success.invite_cancelled': 'تم إلغاء الدعوة',
  'members.success.role_changed': 'تم تحديث الدور',

  // ---- manage_ws ----
  'manage_ws.toast.role': 'تم تحديث الدور',

  // ---- team ----
  'team.toast.role_updated': 'تم تحديث الدور',

  // ---- admin ----
  'admin.toast.role_updated': 'تم تحديث الدور',

  // ---- members ----
  'members.success.member_removed': 'تمت إزالة {name}',
  'members.success.user_created': 'تم إنشاء المستخدم {email}',
  'members.success.user_created_emailed': 'تم إنشاء المستخدم {email}، وأرسلنا إلى {email} رابطًا لتعيين كلمة المرور.',
  'members.success.user_created_no_email': 'تم إنشاء المستخدم {email}. البريد غير مضبوط على الخادم، لذا يمكنه استخدام "نسيت كلمة المرور" في صفحة تسجيل الدخول لتعيين واحدة.',
  'members.org.change_email': 'تغيير البريد',

  // ---- email_change ----
  'email_change.button': 'تغيير البريد',

  // ---- members ----
  'members.org.change_email_title': 'تغيير بريد {name}',
  'members.org.change_email_intro': 'يسجّل هذا الشخص الدخول عبر تسجيل الدخول الموحّد لمؤسستك. استخدم العنوان الذي يرسله مزوّد الهوية له الآن، على أحد نطاقاتك الموثّقة. يصل إشعار إلى العنوانين.',
  'members.org.change_email_done': 'تم تغيير عنوان البريد الإلكتروني.',
  'members.org.role_for': 'دور {name} في المؤسسة',
  'members.org.owner_hint': 'لتغيير المالك، انقل الملكية من الإعدادات.',
  'members.org.confirm_demote': 'هل تريد جعل {name} عضوًا عاديًا في المؤسسة؟ سيفقد الوصول إلى كل مساحة عمل ليس عضوًا فيها بنفسه، ولن يتمكن من إدارة المؤسسة. في تلك المساحات تنتقل الشاشات والملفات التي أضافها إلى مالك المؤسسة، وتُوقف أو تُزال مزامنات المجلدات وروابط Canva واشتراكات الأتمتة التي أعدّها.',
  'members.org.confirm_demote_self': 'هل تريد جعل نفسك عضوًا عاديًا في المؤسسة؟ ستفقد الوصول إلى كل مساحة عمل لست عضوًا فيها بنفسك، ولن تتمكن من إدارة المؤسسة أو هذه القائمة. في تلك المساحات تنتقل الشاشات والملفات التي أضفتها إلى مالك المؤسسة، وتُوقف أو تُزال مزامنات المجلدات وروابط Canva واشتراكات الأتمتة التي أعددتها.',
  'members.org.role_changed': 'تم تغيير دور {name} في المؤسسة.',
  'members.org.role_failed': 'تعذّر تغيير الدور في المؤسسة.',
  'members.org.confirm_remove': 'هل تريد إزالة {name} من {org}؟ سيفقد الوصول إلى كل مساحات العمل فيها وتُلغى دعواته المعلّقة. تنتقل الشاشات والملفات التي أضافها إلى مالك المؤسسة، وتُوقف أو تُزال مزامنات المجلدات وروابط Canva واشتراكات الأتمتة التي أعدّها. لن يعيده تسجيل الدخول الموحّد، لكن دعوته من جديد تعيده.',
  'members.org.scim_managed': 'يديره مزوّد الهوية: غيّره أو أزله من هناك.',
  'members.org.removed': 'تمت إزالة {name} من المؤسسة.',
  'members.org.remove_failed': 'تعذّرت الإزالة.',
  'members.hint.add_user': 'تنشئ أنت الحساب وتعيّن كلمة مروره الآن.',
  'members.hint.invite': 'يصله رابط ويختار كلمة مروره بنفسه.',
  'members.org.tokens_stopped_one': 'توقف رمز API واحد من إنشائه: {names}',
  'members.org.tokens_stopped_other': 'توقف {n} رمز API من إنشائه: {names}',
  'members.org.tokens_stopped_two': 'توقف رمزا API من إنشائه: {names}',
  'members.org.tokens_stopped_few': 'توقفت {n} رموز API من إنشائه: {names}',

  // ---- member_groups ----
  'member_groups.title': 'مجموعات الأعضاء',
  'member_groups.intro': 'أخفِ الصفحات التي لا يحتاج إليها الأشخاص في مساحة العمل هذه. تخفي المجموعة صفحات عن أعضائها أو عن الجميع. من ينتمي إلى عدة مجموعات لا يرى إلا ما لا تخفيه أي منها. تبقى صفحتا الأعضاء والإعدادات ظاهرتين للمسؤولين دائمًا.',
  'member_groups.new': 'مجموعة جديدة',
  'member_groups.new_title': 'مجموعة أعضاء جديدة',
  'member_groups.edit_title': 'تعديل {name}',

  // ---- templates ----
  'templates.edit_title': 'تعديل {name}',

  // ---- auto ----
  'auto.edit_title': 'تعديل {name}',

  // ---- admin ----
  'admin.plan.edit_title': 'تعديل {name}',

  // ---- corp ----
  'corp.em.edit': 'تعديل {name}',

  // ---- sitecache ----
  'sitecache.edit_title': 'تعديل {name}',

  // ---- member_groups ----
  'member_groups.none': 'لا توجد مجموعات أعضاء بعد. يرى الجميع كل صفحة يسمح بها دورهم.',
  'member_groups.load_failed': 'تعذّر تحميل مجموعات الأعضاء.',
  'member_groups.save_failed': 'تعذّر حفظ المجموعة.',
  'member_groups.col.hides': 'تخفي',
  'member_groups.everyone': 'كل من في مساحة العمل هذه',
  'member_groups.n_members_one': 'عضو واحد',
  'member_groups.n_members_other': '{n} عضو',
  'member_groups.n_members_two': 'عضوان',
  'member_groups.n_members_few': '{n} أعضاء',
  'member_groups.n_members_many': '{n} عضوًا',
  'member_groups.n_hidden_one': 'صفحة واحدة',
  'member_groups.n_hidden_other': '{n} صفحة',
  'member_groups.n_hidden_two': 'صفحتان',
  'member_groups.n_hidden_few': '{n} صفحات',
  'member_groups.n_plugin_rules_one': 'قاعدة واحدة لصفحات الإضافات',
  'member_groups.n_plugin_rules_other': '{n} قاعدة لصفحات الإضافات',
  'member_groups.n_plugin_rules_two': 'قاعدتان لصفحات الإضافات',
  'member_groups.n_plugin_rules_few': '{n} قواعد لصفحات الإضافات',
  'member_groups.plus_unlisted_plugins': 'وصفحات الإضافات غير المذكورة فيها',
  'member_groups.confirm_delete': 'هل تريد حذف مجموعة الأعضاء {name}؟ سيرى أعضاؤها الصفحات التي كانت تخفيها من جديد.',
  'member_groups.applies_everyone': 'كل من في مساحة العمل هذه، ومن يُضاف إليها لاحقًا',
  'member_groups.applies_members': 'هؤلاء الأعضاء:',
  'member_groups.no_members': 'لا يوجد أعضاء في مساحة العمل هذه بعد.',
  'member_groups.section_other': 'أخرى',
  'member_groups.plugin_pages': 'صفحات الإضافات',
  'member_groups.plugin_default': 'صفحات الإضافات غير المذكورة في هذه المجموعة، ومنها ما يُثبَّت لاحقًا',
  'member_groups.plugin_default.show': 'إظهارها',

  // ---- corp ----
  'corp.settings.impact_show': 'إظهارها',

  // ---- member_groups ----
  'member_groups.plugin_default.hide': 'إخفاؤها',
  'member_groups.plugin_default_hint': 'اختر الإخفاء لإبعاد صفحات الإضافات الجديدة عن هذه المجموعة حتى تسمح بها أدناه.',
  'member_groups.plugin_state.default': 'كما هو أعلاه',
  'member_groups.plugin_state.show': 'إظهار',

  // ---- menu ----
  'menu.show': 'إظهار',

  // ---- energy ----
  'energy.apply': 'إظهار',

  // ---- forecast ----
  'forecast.group.show': 'إظهار',

  // ---- member_groups ----
  'member_groups.plugin_state.hide': 'إخفاء',

  // ---- social ----
  'social.hide': 'إخفاء',

  // ---- member_groups ----
  'member_groups.plugin_all': 'كل صفحات {name}، الحالية واللاحقة',
  'member_groups.plugin_inactive': 'لا تعمل',
  'member_groups.not_installed': 'قواعد لصفحات إضافات غير مثبتة الآن',
  'member_groups.plugin_add': 'إخفاء صفحة إضافة غير مثبتة بعد',
  'member_groups.plugin_add_hint': 'اكتب plugin:<plugin id>/<page id>، أو plugin:<plugin id>/* لكل صفحاتها. تسري القاعدة عند تثبيت الإضافة.',
  'member_groups.plugin_add_bad': 'استخدم plugin:<plugin id>/<page id> أو plugin:<plugin id>/*.',
  'member_groups.plugin_added': 'تمت إضافة {id}. احفظ للإبقاء عليها.',
  'member_groups.need_name': 'أعطِ المجموعة اسمًا.',
  'member_groups.toast.saved': 'تم حفظ مجموعة الأعضاء.',
  'member_groups.toast.deleted': 'تم حذف مجموعة الأعضاء.',
  'member_groups.intro_view_only': 'يمكن للمجموعة أيضًا أن تجعل الصفحة للاطلاع فقط: يراها أعضاؤها دون أن يغيّروا فيها شيئًا.',
  'member_groups.scope.title': 'ما يمكنهم الوصول إليه',
  'member_groups.scope.hint': 'اقصر هذه المجموعة على بعض مجلدات المحتوى وقوائم التشغيل وعروض الشرائح والشاشات. يظهر كل ما عداها كأنه غير موجود، لهم ولرموز API الخاصة بهم.',
  'member_groups.scope.all': 'كل مساحة العمل',
  'member_groups.scope.limited': 'ما تم تحديده أدناه فقط',
  'member_groups.scope.limited_hint': 'يشمل المجلد ما بداخله من مجلدات. لا يرون إلا صفحات ما تم تحديده، ولا يمكنهم إضافة محتوى خارج هذه المجلدات، ولا إنشاء قوائم التشغيل وعروض الشرائح أو حذفها. إذا لم تختر شيئًا فلن يصلوا إلى شيء.',
  'member_groups.scope.folders': 'مجلدات المحتوى',
  'member_groups.scope.no_folders': 'لا توجد مجلدات في مساحة العمل هذه بعد.',
  'member_groups.scope.no_playlists': 'لا توجد قوائم تشغيل في مساحة العمل هذه بعد.',
  'member_groups.scope.no_screens': 'لا توجد شاشات في مساحة العمل هذه بعد.',
  'member_groups.scope.screens_hint': 'يختارون أيًا من قوائم تشغيلهم يُعرض عليها، ولا شيء غير ذلك.',
  'my_screens.subtitle': 'اختر قائمة التشغيل التي تعرضها كل شاشة من قوائمك.',
  'my_screens.plays': 'تعرض',
  'my_screens.other': 'قائمة تشغيل أخرى (ليست من قوائمك)',
  'my_screens.nothing': 'لم يتم اختيار شيء',
  'my_screens.no_playlists': 'لا توجد لديك قائمة تشغيل لاختيارها بعد. اطلب من مشرف مساحة العمل.',
  'my_screens.empty': 'لا توجد شاشات لعرضها. اطلب من مشرف مساحة العمل.',
  'my_screens.locked_wall': 'جزء من جدار فيديو: تعرض قائمة تشغيل الجدار.',
  'my_screens.locked_head_office': 'المكتب الرئيسي يحدد ما تعرضه هذه الشاشة.',
  'my_screens.scheduled': 'يحدد جدول زمني ما يُعرض الآن. سيُعرض اختيارك عند انتهاء الجدول.',
  'my_screens.confirm': 'عرض "{playlist}" على "{screen}" الآن؟',
  'my_screens.saved': '{screen} تعرض الآن {playlist}.',
  'member_groups.scope.no_slide_decks': 'لا توجد عروض شرائح في مساحة العمل هذه بعد.',
  'member_groups.scope.review_note': 'في مساحة العمل التي تتطلب المراجعة، يرسلون عملهم للمراجعة ثم ينشرونه بعد موافقة أحد المراجعين. ولا يمكنهم أن يكونوا مراجعين.',
  'member_groups.scope.not_limited': 'غير مقيّدين لأنهم مسؤولون: {names}',
  'member_groups.scope.summary': 'مقصورة على {folders} و{playlists}',
  'member_groups.scope.n_slide_decks_one': 'عرض شرائح واحد',
  'member_groups.scope.n_slide_decks_other': '{n} عرض شرائح',
  'member_groups.scope.n_slide_decks_two': 'عرضي شرائح',
  'member_groups.scope.n_slide_decks_few': '{n} عروض شرائح',
  'member_groups.scope.n_slide_decks_many': '{n} عرض شرائح',
  'member_groups.scope.n_screens_one': 'شاشة واحدة',
  'member_groups.scope.n_screens_other': '{n} شاشة',
  'member_groups.scope.n_screens_two': 'شاشتين',
  'member_groups.scope.n_screens_few': '{n} شاشات',
  'member_groups.scope.n_screens_many': '{n} شاشة',
  'member_groups.scope.n_folders_one': 'مجلد واحد',
  'member_groups.scope.n_folders_other': '{n} مجلد',
  'member_groups.scope.n_folders_two': 'مجلدين',
  'member_groups.scope.n_folders_few': '{n} مجلدات',
  'member_groups.scope.n_folders_many': '{n} مجلدًا',
  'member_groups.scope.n_playlists_one': 'قائمة تشغيل واحدة',
  'member_groups.scope.n_playlists_other': '{n} قائمة تشغيل',
  'member_groups.scope.n_playlists_two': 'قائمتي تشغيل',
  'member_groups.scope.n_playlists_few': '{n} قوائم تشغيل',
  'member_groups.col.view_only': 'للاطلاع فقط',
  'member_groups.access.readonly': 'للاطلاع فقط',
  'member_groups.page_access_hint': 'الافتراضي "يمكن التعديل". "للاطلاع فقط" يُبقي الصفحة في الشريط الجانبي مع رفض أي تغيير فيها. الصفحة المخفية تختفي من الشريط الجانبي ويفتح عنوانها الصفحة الرئيسية، والصفحات التي لها API خاص ترفض طلباته أيضًا.',
  'member_groups.access.edit': 'يمكن التعديل',
  'member_groups.access.hidden': 'مخفية',

  // ---- creq ----
  'creq.form.field_off': 'مخفية',

  // ---- social ----
  'social.tab_hidden': 'مخفية',

  // ---- member_groups ----
  'member_groups.locked_full_hint': '(يحتفظ المسؤولون دائمًا بالوصول الكامل)',
  'member_groups.presets': 'التعبئة من إعداد جاهز:',
  'member_groups.preset.content_editor': 'محرر محتوى',
  'member_groups.preset.content_editor_hint': 'الشاشات والمحتوى وقوائم التشغيل والشرائح فقط، والشاشات للاطلاع فقط. تُخفى كل الصفحات الأخرى بما فيها صفحات الإضافات.',
  'member_groups.preset.viewer': 'مثل المشاهد',
  'member_groups.preset.viewer_hint': 'كل الصفحات للاطلاع فقط.',
  'member_groups.preset_applied': 'تمت تعبئة الإعداد الجاهز. راجعه ثم احفظ.',
  'member_groups.readonly_plugin_note': 'لا يشمل "للاطلاع فقط" صفحات الإضافات بعد: أظهرها أو أخفها.',
  'member_groups.readonly_banner': 'للاطلاع فقط: يمكن لمجموعتك رؤية هذه الصفحة دون تغييرها.',
  'member_groups.settings_account_hint': 'الإخفاء يُبقي إعدادات الحساب الخاصة بكل عضو (كلمة المرور، والتحقق بخطوتين، ومفاتيح المرور، واللغة).',

  // ---- manage_ws ----
  'manage_ws.title': 'إدارة مساحات العمل: {user}',
  'manage_ws.staff_note': 'لهذا المستخدم وصول إلى المنصة كلها، والعضويات أدناه إضافة إلى ذلك.',
  'manage_ws.current': 'مساحات العمل الحالية',
  'manage_ws.empty': 'ليس عضوًا في أي مساحة عمل.',
  'manage_ws.add': 'إضافة إلى مساحة عمل',

  // ---- pair_link ----
  'pair_link.workspace': 'إضافة إلى مساحة عمل',

  // ---- manage_ws ----
  'manage_ws.pick_required': 'اختر مساحة عمل لإضافته إليها.',
  'manage_ws.done': 'تم',

  // ---- curbside ----
  'curbside.staff.done': 'تم',

  // ---- auto ----
  'auto.done': 'تم',

  // ---- platform ----
  'platform.rollouts.done': 'تم',

  // ---- imp ----
  'imp.status.done': 'تم',

  // ---- migrate ----
  'migrate.phase.done': 'تم',
  'migrate.status.done': 'تم',

  // ---- mixer ----
  'mixer.pads_done': 'تم',

  // ---- manage_ws ----
  'manage_ws.toast.added': 'تمت الإضافة إلى مساحة العمل',
  'manage_ws.toast.removed': 'تمت الإزالة من مساحة العمل',

  // ---- team ----
  'team.unavailable_desc': 'هذه الميزة غير متاحة أثناء إعادة تصميمها لتعمل مع مساحات العمل. بيانات الفرق الموجودة محفوظة.',
  'team.unavailable_title': 'يُعاد بناء ميزة الفرق',
  'team.title': 'الفرق',
  'team.subtitle': 'إدارة الفرق والوصول المشترك',
  'team.new_team': 'فريق جديد',
  'team.prompt_name': 'اسم الفريق:',
  'team.empty_title': 'لا توجد فرق بعد',
  'team.empty_desc': 'أنشئ فريقًا لمشاركة الأجهزة مع مستخدمين آخرين.',
  'team.your_role': 'دورك: {role}',
  'team.member_count_one': 'عضو واحد',
  'team.member_count_other': '{n} عضو',
  'team.member_count_two': 'عضوان',
  'team.member_count_few': '{n} أعضاء',
  'team.member_count_many': '{n} عضوًا',
  'team.not_found': 'الفريق غير موجود',
  'team.back': 'العودة إلى الفرق',
  'team.delete_team': 'حذف الفريق',
  'team.members_count': 'الأعضاء ({n})',
  'team.invite': '+ دعوة',
  'team.remove_from_team': 'إزالة من الفريق',
  'team.no_members': 'لا يوجد أعضاء بعد',
  'team.shared_devices': 'الأجهزة المشتركة ({n})',
  'team.add_device': '+ إضافة جهاز...',
  'team.no_devices': 'لا توجد أجهزة مشتركة مع هذا الفريق',
  'team.prompt_email': 'البريد الإلكتروني للمدعو:',
  'team.prompt_role': 'الدور (viewer أو editor أو owner):',
  'team.toast.invalid_role': 'دور غير صالح',
  'team.toast.invitation_sent': 'تم إرسال الدعوة',
  'team.toast.member_removed': 'تمت إزالة العضو',
  'team.toast.device_added': 'تمت إضافة الجهاز إلى الفريق',
  'team.toast.device_removed': 'تمت إزالة الجهاز من الفريق',
  'team.toast.deleted': 'تم حذف الفريق',

  // ---- templates ----
  'templates.subtitle': 'شرائح وأدوات جاهزة. املأ نموذجًا لتحصل على أداة لقوائم تشغيلك.',
  'templates.tab_installed': 'المثبتة',
  'templates.filter_status_installed': 'المثبتة',
  'templates.loading': 'جارٍ التحميل…',

  // ---- queue ----
  'queue.widget.loading': 'جارٍ التحميل…',

  // ---- curbside ----
  'curbside.widget.loading': 'جارٍ التحميل…',

  // ---- social ----
  'social.loading': 'جارٍ التحميل…',

  // ---- bi ----
  'bi.w_loading': 'جارٍ التحميل…',

  // ---- templates ----
  'templates.import': 'استيراد…',
  'templates.kind': 'النوع:',
  'templates.kind_code': 'كود',

  // ---- creq ----
  'creq.pub.code': 'كود',

  // ---- support ----
  'support.col_code': 'كود',

  // ---- templates ----
  'templates.trust_verified': 'موثّق · {signer}',
  'templates.trust_verified_tip': 'موقّع بمفتاح كتالوج يثق به هذا الخادم، والحزمة مطابقة للكتالوج الموقّع.',
  'templates.trust_unverified': 'استيراد غير موثّق',
  'templates.trust_unverified_tip': 'استُورد يدويًا، ولم يراجع أحد هذه الحزمة أو يوقّعها.',
  'templates.network_hosts': 'يتصل بـ:',
  'templates.network_none': 'لا يرسل أي طلبات عبر الشبكة.',
  'templates.revoked': 'سحبه الكتالوج ولم يعد صالحًا للاستخدام',
  'templates.use': 'استخدام…',
  'templates.uninstall': 'إلغاء التثبيت',
  'templates.uninstall_title': 'إلغاء تثبيت القالب',
  'templates.uninstall_confirm': 'هل تريد إلغاء تثبيت {name} v{version} من هذا الخادم؟ يؤثر هذا في كل مساحات العمل.',
  'templates.toast_uninstalled': 'تم إلغاء تثبيت {name}.',
  'templates.still_used_title': 'القالب ما زال مستخدمًا',
  'templates.still_used_desc': 'ما زالت أدوات ({n}) تستخدم {name}. احذف هذه الأدوات أو غيّرها أولًا:',
  'templates.go_widgets': 'الانتقال إلى الأدوات',
  'templates.installed_empty_title': 'لا توجد قوالب مثبتة بعد',
  'templates.installed_empty_admin': 'ثبّت واحدًا من علامة تبويب المكتبة، أو استورد ملف ‎.sttemplate.',
  'templates.installed_empty_user': 'اطلب من مسؤول الخادم تثبيت قوالب من المكتبة.',
  'templates.network_off_title': 'مكتبة المجتمع متوقفة',
  'templates.network_off_desc': 'لا يتصل هذا الخادم بكتالوج القوالب ما لم يفعّله مسؤول، فلا شيء يتصل بالخارج افتراضيًا. يمكن رغم ذلك استيراد القوالب من ملف أو من حزمة كتالوج دون اتصال.',
  'templates.network_off_ask_admin': 'اطلب من مسؤول الخادم تفعيلها.',
  'templates.enable_network': 'تفعيل مكتبة المجتمع',
  'templates.toast_network_on': 'تم تفعيل مكتبة المجتمع.',
  'templates.toast_network_off': 'تم إيقاف مكتبة المجتمع.',
  'templates.catalog_disabled': 'معطّل',

  // ---- sso ----
  'sso.disabled': 'معطّل',

  // ---- templates ----
  'templates.catalog_key': 'مفتاح التوقيع',
  'templates.last_checked': 'آخر فحص',
  'templates.serial': 'الرقم التسلسلي',
  'templates.check_now_disabled': 'فعّل مكتبة المجتمع (وهذا الكتالوج مع رابط له) أولًا.',
  'templates.checking': 'جارٍ الفحص…',

  // ---- rooms ----
  'rooms.testing': 'جارٍ الفحص…',

  // ---- templates ----
  'templates.toast_checked': 'تم تحديث الكتالوج: القوالب {n}.',
  'templates.stale': 'انتهت صلاحية هذا الكتالوج في {date} ولم يُحدَّث. ما زالت قوالبه تعمل، لكن قد تفوتك تحديثات أو قوالب مسحوبة.',
  'templates.last_error': 'فشل آخر فحص:',
  'templates.catalog_empty': 'لا توجد قوالب بعد. افحص الآن، أو استورد حزمة دون اتصال.',
  'templates.catalog_off': 'هذا الكتالوج معطّل.',
  'templates.no_catalogs': 'لا توجد كتالوجات مضبوطة',
  'templates.badge_new': 'جديد',
  'templates.badge_updated': 'محدَّث',
  'templates.update_available': 'يتوفر تحديث: v{from} ← v{to}',
  'templates.installed_version': 'المثبّت v{version}',
  'templates.search_placeholder': 'البحث في القوالب…',
  'templates.search_label': 'البحث في القوالب بالاسم أو الوصف أو الوسم',
  'templates.filter_status_all': 'كل القوالب',
  'templates.filter_status_not_installed': 'غير المثبتة',

  // ---- admin ----
  'admin.updater_not_installed': 'غير المثبتة',

  // ---- templates ----
  'templates.filter_status_updates': 'تتوفر لها تحديثات',
  'templates.filter_status_new': 'الجديدة أو المحدَّثة',
  'templates.filter_orientation_all': 'أي اتجاه',

  // ---- stock ----
  'stock.orientation_any': 'أي اتجاه',

  // ---- templates ----
  'templates.filter_tag_all': 'كل الوسوم',
  'templates.no_matches': 'لا توجد قوالب تطابق عوامل التصفية هذه.',
  'templates.shown_of': 'يظهر {shown} من {total}',
  'templates.bulk_select_shown': 'تحديد كل الظاهر ({n})',
  'templates.bulk_select_one': 'تحديد {name}',
  'templates.bulk_install_selected': 'تثبيت المحدد ({n})',
  'templates.bulk_install_none': 'تثبيت المحدد',
  'templates.bulk_update_all': 'تحديث الكل ({n})',
  'templates.bulk_title': 'تثبيت القوالب ({n})',
  'templates.bulk_row_install': 'v{version}',
  'templates.bulk_row_update': 'تحديث v{from} ← v{to}',
  'templates.bulk_code_warning': 'قوالب الكود في هذه القائمة: {n}. يشغّل كل منها كودًا من جهة أخرى على شاشاتك (معزولًا ودون وصول إلى لوحة التحكم هذه)، ولا يتصل إلا بالمضيفات المذكورة:',
  'templates.bulk_confirm': 'تثبيت {n}',
  'templates.bulk_progress': 'جارٍ تثبيت {done} من {total}: {name}',
  'templates.bulk_stop': 'التوقف بعد هذا',
  'templates.bulk_done': 'تم تثبيت {ok} من {total}.',
  'templates.bulk_failed': 'تعذّر تثبيت {n}:',
  'templates.bulk_all_ok': 'اكتمل كل شيء.',
  'templates.needs_server': 'يتطلب إصدار الخادم {version} أو أحدث.',
  'templates.install_title': 'تثبيت {name}',
  'templates.update_title': 'تحديث {name}',
  'templates.install_confirm': 'هل تريد تثبيت {name} v{version} من كتالوج {catalog}؟',
  'templates.code_warning': 'هذا قالب كود: يشغّل كودًا من جهة أخرى على شاشاتك (معزولًا ودون وصول إلى لوحة التحكم هذه).',
  'templates.slide_note': 'قالب الشريحة وصفي فقط: لا يعمل منه أي كود في أي مكان.',
  'templates.install_instance_wide': 'التثبيت يجعله متاحًا لكل مساحات العمل على هذا الخادم.',
  'templates.toast_installed': 'تم تثبيت {name} v{version}.',
  'templates.import_title': 'استيراد قالب',
  'templates.import_desc': 'ملف ‎.sttemplate (موقّع أو لا)، أو مجلد قالب مضغوط بصيغة zip، أو حزمة كتالوج دون اتصال.',
  'templates.import_bundle': 'هذه حزمة كتالوج دون اتصال',
  'templates.import_bundle_hint': 'ملف zip يحتوي على index.json وindex.json.sig وpackages/، للخوادم التي لا تتصل بالإنترنت.',
  'templates.import_pick_file': 'اختر ملفًا أولًا.',

  // ---- migrate ----
  'migrate.choose_file': 'اختر ملفًا أولًا.',

  // ---- templates ----
  'templates.importing': 'جارٍ الاستيراد…',
  'templates.toast_imported': 'تم استيراد {name} v{version}.',
  'templates.toast_bundle': 'تم استيراد حزمة {catalog}: القوالب {n}، والحزم {packages}.',
  'templates.settings_title': 'إعدادات القوالب',
  'templates.setting_network': 'مكتبة المجتمع (جلب كتالوجات القوالب)',
  'templates.setting_network_hint': 'عند التفعيل ينزّل هذا الخادم الفهرس الموقّع لكل كتالوج مفعّل عند بدء التشغيل ومرة يوميًا. متوقف افتراضيًا.',
  'templates.setting_unsigned': 'السماح بقوالب الكود غير الموقّعة',
  'templates.setting_unsigned_hint': 'قوالب الكود التي لم يوقّعها كتالوج موثوق تشغّل كودًا لم يراجعه أحد. اتركه متوقفًا ما لم تكتبها بنفسك.',
  'templates.unsigned_type_phrase': 'لتفعيله، اكتب الجملة أدناه حرفيًا:',
  'templates.unsigned_enable': 'السماح بالكود غير الموقّع',
  'templates.toast_unsigned_on': 'تم السماح بقوالب الكود غير الموقّعة.',
  'templates.toast_unsigned_off': 'تم إيقاف قوالب الكود غير الموقّعة.',
  'templates.catalogs': 'الكتالوجات',
  'templates.col_catalog': 'الكتالوج',
  'templates.col_key': 'معرّف المفتاح',
  'templates.builtin': 'مدمج',
  'templates.no_url': 'بلا رابط (حزم دون اتصال فقط)',
  'templates.remove_catalog_confirm': 'هل تريد إزالة الكتالوج "{id}"؟ تبقى القوالب المثبتة كما هي.',
  'templates.toast_catalog_removed': 'تمت إزالة الكتالوج.',
  'templates.add_catalog': 'إضافة كتالوج',
  'templates.add_catalog_hint': 'الكتالوج ملف index.json موقّع على أي خادم ويب، أو بلا رابط لحزم دون اتصال. لا تضف إلا مفتاحًا من جهة تثق بها، فهو يحدد ما سيثبّته هذا الخادم.',
  'templates.catalog_id': 'المعرّف',
  'templates.catalog_url': 'رابط الفهرس (اختياري)',
  'templates.catalog_pubkey': 'المفتاح العام (PEM)',
  'templates.add_catalog_btn': 'إضافة الكتالوج',
  'templates.toast_catalog_added': 'تمت إضافة الكتالوج.',
  'templates.use_title': 'استخدام {name}',

  // ---- ai_guide ----
  'ai_guide.use': 'استخدام {name}',

  // ---- templates ----
  'templates.widget_name': 'اسم الأداة',
  'templates.fill_zone': 'ملء المنطقة',
  'templates.fill_zone_help': 'يتمدد ليملأ المنطقة التي يُعرض فيها دون حواف سوداء. يبقى حجم النص كما هو وتتمدد المسافات فقط. اتركه متوقفًا للتصاميم ذات الخلفية المصورة.',
  'templates.code_values_visible': 'كل ما تدخله هنا يراه كود هذا القالب. لا تضع فيه كلمات مرور أو مفاتيح.',
  'templates.preview_updating': 'جارٍ التحديث…',
  'templates.create': 'إنشاء الأداة',
  'templates.toast_widget_created': 'تم إنشاء الأداة "{name}".',
  'templates.toast_widget_saved': 'تم حفظ الأداة.',
  'templates.created_title': 'تم إنشاء "{name}".',
  'templates.created_desc': 'تجدها في صفحة الأدوات. أضفها إلى قائمة تشغيل الآن، أو لاحقًا من محرر قوائم التشغيل.',
  'templates.created_again': 'تحتاج إلى واحدة لشاشة أخرى؟ استخدم القالب من جديد، أو كرّر هذه الأداة من صفحة الأدوات، وتُعدَّل كل نسخة على حدة.',
  'templates.in_use_one': 'في أداة واحدة',
  'templates.in_use_many': 'في أدوات ({count})',
  'templates.use_again_hint': 'استخدمه من جديد لشاشة أخرى',
  'templates.choose_playlist': 'اختر قائمة تشغيل…',
  'templates.added_to_playlist': 'تمت الإضافة إلى {name}.',
  'templates.added_to_playlist_draft': 'تمت الإضافة إلى {name}. تعرضها الشاشات بعد نشر قائمة التشغيل.',
  'templates.tz_screen': 'المنطقة الزمنية للشاشة نفسها',
  'templates.locale_placeholder': 'مثال: ar أو en (الفارغ = لغة الشاشة)',
  'templates.ds_missing': 'غير موجود في مساحة العمل هذه',
  'templates.ds_empty': 'لا توجد مصادر بيانات في مساحة العمل هذه بعد.',
  'templates.image_choose': 'اختيار…',

  // ---- bi ----
  'bi.w_choose': 'اختيار…',

  // ---- templates ----
  'templates.image_default': 'صورة القالب',
  'templates.image_none': 'بلا صورة',
  'templates.image_bundled': 'صورة القالب ({file})',
  'templates.widget_template_missing': 'القالب {key} غير متاح: {error}',
  'templates.builtin_note': 'التصاميم المدمجة متاحة دائمًا دون اتصال:',

  // ---- designer ----
  'designer.title': 'مصمّم المحتوى',
  'designer.subtitle': 'صمّم محتوى متجددًا للافتاتك',
  'designer.ai.title': '✨ إنشاء بالذكاء الاصطناعي',
  'designer.ai.placeholder': 'صف لافتتك، مثل "تخفيضات الصيف، خصم 20% على الأطباق الرئيسية، ألوان زاهية عصرية"',
  'designer.ai.generate': 'إنشاء التصميم',
  'designer.ai.generating': 'جارٍ الإنشاء…',
  'designer.ai.contacting': 'جارٍ الإنشاء… النص سريع، والصور تضيف نحو 10 إلى 30 ث',
  'designer.ai.done': 'أُنشئت العناصر ({n}). عدّلها ثم انشر.',
  'designer.ai.done_imgwarn': 'أُنشئت العناصر ({n})، لكن تعذّر توليد صورة (النص جاهز). يمكنك النشر.',
  'designer.ai.images_title': 'صور الذكاء الاصطناعي (اختياري)',
  'designer.ai.images_desc': 'ولّد خلفية (ورسمًا أماميًا) من وصفك. وجّهه إلى خادم sd.cpp أو ComfyUI محلي أو إلى OpenAI. عند الإيقاف: نص وأشكال فقط.',
  'designer.ai.image_provider': 'مزوّد الصور',
  'designer.ai.image_off': 'متوقف (نص وأشكال فقط)',
  'designer.ai.image_base_url': 'رابط خدمة الصور',
  'designer.ai.image_model': 'نموذج الصور',

  // ---- private_ai ----
  'private_ai.image_model': 'نموذج الصور',

  // ---- designer ----
  'designer.ai.image_model_ph': 'اختياري، مثل gpt-image-2.6-sunburst، ويُترك فارغًا لـ sd.cpp أو ComfyUI',
  'designer.ai.image_api_key': 'مفتاح API للصور (اختياري)',
  'designer.ai.image_key_ph': 'الفارغ = استخدام المفتاح أعلاه',
  'designer.ai.image_key_hint': 'فقط إذا كان مزوّد الصور يحتاج إلى مفتاح مختلف عن خدمة النص (مثل نموذج نص محلي مع صور OpenAI). الفارغ يستخدم المفتاح أعلاه، ولا يحتاج sd.cpp أو ComfyUI المحليان إلى مفتاح.',
  'designer.ai.failed': 'فشل الإنشاء',
  'designer.ai.need_prompt': 'أدخل وصفًا أولًا',
  'designer.ai.settings_title': 'إعدادات التصميم بالذكاء الاصطناعي',
  'designer.ai.settings_desc': 'استخدم خدمتك المتوافقة مع OpenAI: سحابة OpenAI، أو Ollama أو LM Studio على خادمك. يحاسبك المزوّد مباشرة، ويُحفظ المفتاح مشفّرًا ولا يظهر مرة أخرى.',
  'designer.ai.base_url': 'الرابط الأساسي للخدمة',
  'designer.ai.load_models': 'تحميل النماذج',
  'designer.ai.loading_models': 'جارٍ تحميل النماذج…',
  'designer.ai.models_loaded': 'تم تحميل النماذج ({n})، اختر واحدًا أعلاه',
  'designer.ai.models_failed': 'تعذّر تحميل النماذج',
  'designer.ai.need_base_url': 'أدخل رابط الخدمة أولًا',
  'designer.ai.api_key': 'مفتاح API',

  // ---- social ----
  'social.f_api_key': 'مفتاح API',

  // ---- ai_settings ----
  'ai_settings.api_key': 'مفتاح API',

  // ---- designer ----
  'designer.ai.key_set': '•••••• محفوظ، اتركه فارغًا للإبقاء عليه',
  'designer.ai.key_placeholder': 'اتركه فارغًا إذا لم تكن خدمتك تحتاج إلى مفتاح',
  'designer.ai.key_hint': 'يُحفظ مشفّرًا على الخادم. الخدمات المحلية (Ollama) لا تحتاج إلى مفتاح عادة.',
  'designer.ai.saved': 'تم حفظ إعدادات الذكاء الاصطناعي',
  'designer.ai.save_failed': 'تعذّر حفظ إعدادات الذكاء الاصطناعي',
  'designer.ai.asset_failed': 'تعذّر تحميل صورة مولّدة.',
  'designer.load_design': 'تحميل تصميم',
  'designer.export_png': 'تصدير PNG',
  'designer.publish': 'نشر إلى المكتبة',
  'designer.preview_hint': 'انقر على العناصر لتحديدها، واسحبها لنقلها. تتحدّث المعاينة مباشرة.',
  'designer.add_element': 'إضافة عنصر',
  'designer.layers': 'الطبقات',
  'designer.no_elements': 'لا توجد عناصر بعد',
  'designer.save_design_file': 'حفظ ملف التصميم',
  'designer.qr_label': 'رمز QR',
  'designer.loading_news': 'جارٍ تحميل الأخبار...',
  'designer.no_items': 'لا توجد عناصر',
  'designer.feed_unavailable': 'الخلاصة غير متاحة',
  'designer.countdown_now': 'الآن!',
  'designer.widget_name': 'تصميم {date}',
  'designer.el.heading': 'عنوان',

  // ---- queue ----
  'queue.widget.label': 'عنوان',

  // ---- curbside ----
  'curbside.text.heading': 'عنوان',
  'curbside.text.widget_heading': 'عنوان',

  // ---- social ----
  'social.w_title': 'عنوان',

  // ---- designer ----
  'designer.el.ticker': 'شريط متحرك',

  // ---- social ----
  'social.layout_ticker': 'شريط متحرك',

  // ---- designer ----
  'designer.el.qr': 'رمز QR',
  'designer.bg.black': 'أسود',
  'designer.bg.dark_blue': 'أزرق داكن',
  'designer.bg.dark_gradient': 'تدرج داكن',
  'designer.bg.blue_gradient': 'تدرج أزرق',
  'designer.bg.sunset': 'غروب',
  'designer.bg.ocean': 'محيط',
  'designer.bg.forest': 'غابة',
  'designer.bg.dark_red': 'أحمر داكن',
  'designer.bg.white': 'أبيض',
  'designer.default.text': 'اكتب نصك هنا',
  'designer.default.heading': 'عنوان رئيسي',
  'designer.default.coming_soon': 'قريبًا',
  'designer.prompt.video_url': 'رابط الفيديو (MP4):',
  'designer.prompt.weather_location': 'المدينة، المنطقة:',
  'designer.prompt.rss_url': 'رابط خلاصة RSS:',
  'designer.prompt.qr_url': 'رابط رمز QR:',
  'designer.prompt.countdown_date': 'التاريخ المستهدف (YYYY-MM-DD):',
  'designer.prompt.webpage_url': 'رابط صفحة الويب:',
  'designer.prop.font': 'الخط',
  'designer.prop.bold': 'عريض',

  // ---- menu ----
  'menu.theme.bold': 'عريض',

  // ---- designer ----
  'designer.prop.shadow': 'ظل',
  'designer.prop.loop': 'تكرار',

  // ---- mixer ----
  'mixer.pad_loop': 'تكرار',

  // ---- designer ----
  'designer.prop.opacity': 'الشفافية',
  'designer.prop.speed': 'السرعة (بالثواني)',
  'designer.prop.text_color': 'لون النص',

  // ---- kiosk ----
  'kiosk.text_color': 'لون النص',

  // ---- designer ----
  'designer.prop.bg_color': 'لون الخلفية',
  'designer.prop.target_date': 'التاريخ المستهدف',
  'designer.prop.shape_rect': 'مستطيل',
  'designer.prop.shape_circle': 'دائرة',
  'designer.toast.published': 'نُشر كأداة! عيّنه لإحدى مناطق التخطيط.',
  'designer.toast.publish_failed': 'فشل النشر',
  'designer.toast.export_failed': 'فشل التصدير: {error}',
  'designer.toast.loaded': 'تم تحميل التصميم',
  'designer.toast.invalid_file': 'ملف تصميم غير صالح',

  // ---- kiosk ----
  'kiosk.title': 'صفحات الكشك',
  'kiosk.subtitle': 'أنشئ واجهات تفاعلية لشاشات اللمس',
  'kiosk.new_page': 'صفحة كشك جديدة',
  'kiosk.prompt_name': 'اسم صفحة الكشك:',
  'kiosk.empty_title': 'لا توجد صفحات كشك بعد',
  'kiosk.empty_desc': 'أنشئ واجهة لمس تفاعلية لشاشاتك.',
  'kiosk.label': 'صفحة كشك',
  'kiosk.confirm_delete': 'هل تريد حذف صفحة الكشك "{name}"؟ لا يمكن التراجع عن هذا.',
  'kiosk.toast.deleted': 'تم حذف صفحة الكشك',
  'kiosk.toast.delete_failed': 'تعذّر الحذف',
  'kiosk.toast.delete_in_use': 'ما زالت هذه الصفحة مستخدمة: {names}. أزلها من هناك أولًا.',
  'kiosk.site_hint': 'إذا بقيت هذه المساحة فارغة، فالموقع لا يسمح بعرضه داخل صفحة أخرى.',
  'kiosk.toast.saved': 'تم حفظ صفحة الكشك',
  'kiosk.not_found': 'الصفحة غير موجودة',
  'kiosk.back': 'العودة إلى صفحات الكشك',
  'kiosk.page_settings': 'إعدادات الصفحة',
  'kiosk.subtitle_label': 'العنوان الفرعي',

  // ---- menu ----
  'menu.subtitle': 'العنوان الفرعي',

  // ---- a11y ----
  'a11y.part.subtitle': 'العنوان الفرعي',

  // ---- kiosk ----
  'kiosk.idle_title': 'عنوان شاشة الخمول',
  'kiosk.idle_default': 'المس للبدء',
  'kiosk.idle_timeout': 'مهلة الخمول (بالثواني)',
  'kiosk.button_color': 'لون الزر',
  'kiosk.button_hover': 'لون الزر عند التمرير',
  'kiosk.buttons': 'الأزرار',
  'kiosk.add_btn': '+ إضافة',
  'kiosk.icon_placeholder': 'رمز تعبيري',
  'kiosk.sublabel_placeholder': 'تسمية فرعية',
  'kiosk.action_none': 'بلا إجراء',
  'kiosk.action_url': 'فتح رابط',
  'kiosk.action_page': 'الانتقال إلى صفحة',
  'kiosk.url_placeholder': 'رابط أو صفحة',
  'kiosk.no_buttons': 'لا توجد أزرار بعد',
  'kiosk.new_button': 'زر جديد',

  // ---- qr ----
  'qr.intro': 'روابط قصيرة تعدّ مرات المسح. ضع واحدًا في رمز QR على شريحة (عنصر QR ← رابط متتبَّع) أو نزّل رمز QR الخاص به. يمكنك تغيير وجهة الرابط لاحقًا دون تغيير الرمز. تُعدّ مرات المسح دون حفظ أي شيء عن الشخص.',
  'qr.new': 'رابط متتبَّع جديد',
  'qr.edit_title': 'تعديل "{name}"',

  // ---- alerts ----
  'alerts.edit_title': 'تعديل "{name}"',

  // ---- capf ----
  'capf.edit_title': 'تعديل "{name}"',

  // ---- qr ----
  'qr.empty': 'لا توجد روابط متتبَّعة بعد.',
  'qr.copied': 'تم نسخ العنوان القصير',
  'qr.scans_one': 'عملية مسح واحدة',
  'qr.scans_other': '{n} عملية مسح',
  'qr.scans_two': 'عمليتا مسح',
  'qr.scans_few': '{n} عمليات مسح',
  'qr.last7': '{n} خلال آخر 7 أيام',
  'qr.stats': 'عمليات المسح',
  'qr.download': 'تنزيل رمز QR',
  'qr.last30': 'آخر 30 يومًا',

  // ---- energy ----
  'energy.preset.last_30': 'آخر 30 يومًا',

  // ---- qr ----
  'qr.platforms': 'iPhone ‏{ios} · Android ‏{android} · أخرى {other}',
  'qr.last_scan': 'آخر مسح {when}',
  'qr.confirm_delete': 'هل تريد حذف "{name}"؟ ستتوقف رموز QR التي تستخدمه عن العمل.',
  'qr.private_origin': 'تستخدم لوحة التحكم من {origin}، ولا تستطيع الهواتف خارج شبكتك الوصول إليه. افتح اللوحة من عنوانها العام قبل نسخ الرموز أو تنزيلها.',
  'qr.f.name_ph': 'رمز QR لقائمة الغداء',
  'qr.f.target': 'يفتح',
  'qr.f.target_hint': 'تغيير هذا يحدّث كل رمز QR يستخدم الرابط.',
  'qr.f.enabled': 'مفعّل (عند الإيقاف يظهر للماسح "no longer active")',

  // ---- data_sources ----
  'data_sources.title': 'مصادر البيانات والتكاملات',
  'data_sources.subtitle': 'اربط التقاويم الخارجية (‎.ics/Webcal) وواجهات API، واعرض قيمًا متجددة في شرائحك باستخدام {{ds:slug.field}}.',
  'data_sources.add_new': 'مصدر بيانات جديد',
  'data_sources.empty_title': 'لا توجد مصادر بيانات مربوطة',
  'data_sources.empty_desc': 'اربط رابط تقويم iCal / Webcal من Google Calendar أو Outlook أو Apple Calendar أو أي خلاصة iCal عامة لعرض حالة الغرف والمواعيد والجداول مباشرة.',
  'data_sources.add_first': 'ربط أول مصدر بيانات',
  'data_sources.view_variables': 'عرض متغيرات القالب',
  'data_sources.sync_now': 'المزامنة الآن',
  'data_sources.synced_ok': 'تمت مزامنة مصدر البيانات',
  'data_sources.last_changed_label': 'آخر تغيير',
  'data_sources.last_changed_hint': 'آخر مرة تغيّرت فيها البيانات. لا تُعاد تحميل الشرائح التي تستخدمها إلا عندها.',
  'data_sources.synced_unchanged': 'تمت المزامنة. لا تغيير، فلم تُحمَّل الشاشات من جديد.',
  'data_sources.synced_changed': 'تمت المزامنة. تغيّرت البيانات، وستُحمَّل الشاشات التي تعرضها من جديد.',
  'data_sources.synced_changed_keys': 'تمت المزامنة. ما تغيّر: {keys}. ستُحمَّل الشاشات التي تعرضها من جديد.',
  'data_sources.synced_changed_keys_unused': 'تمت المزامنة. ما تغيّر: {keys}. لا تعرض أي شريحة هذه الحقول، فلن تُحمَّل أي شاشة من جديد.',
  'data_sources.created_ok': 'تم إنشاء مصدر البيانات ومزامنته',
  'data_sources.failed_load': 'تعذّر تحميل مصادر البيانات',
  'data_sources.deleted_ok': 'تم حذف مصدر البيانات',
  'data_sources.edit_title': 'تعديل مصدر البيانات',
  'data_sources.create_title': 'ربط مصدر بيانات جديد',
  'data_sources.integration_type': 'نوع التكامل',
  'data_sources.type_ical': '📅 iCalendar / Webcal ‏(‎.ics)',
  'data_sources.type_weather': '🌤️ الطقس (Open-Meteo، دون مفتاح)',
  'data_sources.weather_location_placeholder': 'مثال: القاهرة، أو Springfield, Illinois',
  'data_sources.weather_location_hint': 'اسم مكان للبحث عنه، أو اتركه فارغًا وأدخل الإحداثيات أدناه. مع الإحداثيات يكون هذا الاسم الظاهر فقط.',
  'data_sources.weather_latitude_label': 'خط العرض (اختياري)',
  'data_sources.weather_longitude_label': 'خط الطول (اختياري)',
  'data_sources.weather_units_metric': 'مترية (°C، كم/س)',
  'data_sources.weather_units_imperial': 'إمبراطورية (°F، ميل/س)',
  'data_sources.weather_locale_label': 'لغة الطقس',
  'data_sources.weather_attribution': 'بيانات الطقس من Open-Meteo.com (CC BY 4.0).',
  'data_sources.weather_location_required': 'أدخل مكانًا، أو خطي العرض والطول معًا.',
  'data_sources.weather_test_success': '✅ تم العثور على الطقس في {location}.',
  'data_sources.weather_var_location': 'اسم المكان',
  'data_sources.weather_var_units': 'الوحدة (C / F)',
  'data_sources.weather_var_icon': 'أيقونة الحالة',
  'data_sources.weather_var_humidity': 'الرطوبة',
  'data_sources.weather_var_wind': 'سرعة الرياح',
  'data_sources.weather_var_day_name': 'الغد (اسم اليوم)',
  'data_sources.weather_var_day_high': 'العظمى غدًا',
  'data_sources.weather_var_day_low': 'الصغرى غدًا',
  'data_sources.interval_30min': 'كل 30 دقيقة',
  'data_sources.type_api_soon': '🌐 REST API ‏(JSON)، قريبًا',
  'data_sources.type_sheets_soon': '📊 Google Sheets، قريبًا',
  'data_sources.name_label': 'الاسم *',
  'data_sources.name_placeholder': 'مثال: قاعة اجتماعات القاهرة',
  'data_sources.slug_label': 'المعرّف',
  'data_sources.slug_placeholder': 'مثال: room_cairo',
  'data_sources.slug_hint': 'يُستخدم في القوالب: {{ds:slug.field}}',
  'data_sources.url_label': 'رابط iCalendar / Webcal *',
  'data_sources.url_placeholder': 'https://calendar.google.com/.../basic.ics أو webcal://...',
  'data_sources.url_hint': 'رابط iCal/ICS عام أو سري من Google Calendar أو Outlook أو Nextcloud أو iCloud وغيرها.',
  'data_sources.advanced_options': '⚙️ خيارات متقدمة (التصفية، والمنطقة الزمنية، والخصوصية)',
  'data_sources.interval_label': 'فترة المزامنة',
  'data_sources.interval_1min': 'كل دقيقة',
  'data_sources.interval_5min': 'كل 5 دقائق (موصى به)',
  'data_sources.interval_15min': 'كل 15 دقيقة',
  'data_sources.interval_1hr': 'كل ساعة',
  'data_sources.lookahead_label': 'الفترة القادمة (بالأيام)',
  'data_sources.filter_include_label': 'تضمين ما يحتوي على (كلمة)',
  'data_sources.filter_include_placeholder': 'مثال: اجتماع، إعادة التدوير',
  'data_sources.filter_exclude_label': 'استبعاد ما يحتوي على (كلمة)',
  'data_sources.filter_exclude_placeholder': 'مثال: ملغى، خاص',
  'data_sources.language_label': 'لغة عرض الحالة',
  'data_sources.language_de': 'الألمانية (Frei / Belegt)',
  'data_sources.language_en': 'الإنجليزية (Available / Busy)',
  'data_sources.max_events_label': 'الحد الأقصى للأحداث (من 1 إلى 200)',
  'data_sources.max_events_hint': 'الأحداث القادمة ضمن الفترة، بما فيها المتكررة. أداة التقويم التي تعرض عدة أيام أو تعدّ تنازليًا لتواريخ بعيدة تحتاج إلى أكثر من 10 الافتراضية.',
  'data_sources.privacy_label': '🔒 وضع الخصوصية: إخفاء عناوين الاجتماعات وأوصافها على الشاشة (يظهر "مشغولة" فقط)',
  'data_sources.test_btn': '🧪 اختبار الاتصال ومعاينة البيانات الحية',
  'data_sources.testing': 'جارٍ اختبار الاتصال...',
  'data_sources.test_url_required': 'أدخل رابط iCal أولًا.',
  'data_sources.test_success': '✅ نجح الاتصال! الأحداث القادمة: {n}.',
  'data_sources.test_plugin_ok': '✅ نجح الاتصال. معاينة الحقول:',
  'data_sources.test_failed': '❌ فشل الاتصال: {err}',
  'data_sources.source_label': 'المصدر:',
  'data_sources.last_sync_label': 'آخر مزامنة:',
  'data_sources.inline_data': 'بيانات مدخلة يدويًا',
  'data_sources.click_tag_copy': 'انقر على الوسم لنسخه إلى قالب شريحتك:',
  'data_sources.fill_required': 'أدخل الاسم ورابط iCal.',
  'data_sources.saving': 'جارٍ الحفظ...',
  'data_sources.tag_copied': 'تم النسخ إلى الحافظة!',
  'data_sources.status_frei': 'الحالة (متاحة / مشغولة)',
  'data_sources.status_detail_label': 'تفاصيل الحالة (مثل: متاحة حتى 14:00)',
  'data_sources.current_event_label': 'الاجتماع أو الحدث الحالي',
  'data_sources.next_event_label': 'الاجتماع أو الحدث القادم',
  'data_sources.next_time_label': 'وقت الحدث القادم',
  'data_sources.agenda_text_label': 'جدول أعمال اليوم (عدة أسطر)',
  'data_sources.event_1_title_label': 'عنوان الحدث 1',
  'data_sources.event_1_time_label': 'وقت الحدث 1',
  'data_sources.event_2_title_label': 'عنوان الحدث 2',
  'data_sources.event_2_time_label': 'وقت الحدث 2',
  'data_sources.confirm_delete': 'هل تريد حذف مصدر البيانات "{name}"؟',
  'data_sources.delete_used_by': "يُستخدم في {n} من الشرائح أو الأدوات، وسيبقى مكانه فيها فارغًا:",
  'data_sources.subtitle2': 'اربط جدول بيانات أو API أو تقويمًا أو خلاصة مرة واحدة، وستتحدّث كل شاشة تستخدمه بنفسها. ضع قيمة على شريحة باستخدام {{ds:slug.key}}.',
  'data_sources.connect': 'ربط بيانات',
  'data_sources.gallery_title': 'ربط بيانات',
  'data_sources.kind.sheets': 'Google Sheets',
  'data_sources.kind.rest': 'REST API',
  'data_sources.kind.table': 'جدول يدوي',
  'data_sources.kind.csv': 'ملف CSV',
  'data_sources.kind.rss': 'RSS / خلاصة أخبار',
  'data_sources.tag.popular': 'الأكثر استخدامًا',
  'data_sources.tag.no_setup': 'دون إعداد',

  // ---- ai_guide ----
  'ai_guide.setup.none': 'دون إعداد',

  // ---- data_sources ----
  'data_sources.tag.plugin': 'إضافة',

  // ---- platform ----
  'platform.att.col_plugin': 'إضافة',

  // ---- data_sources ----
  'data_sources.pitch.sheets': 'قوائم الطعام والأسعار ومؤشرات الأداء ولوحات الترتيب. عدّل الجدول فتتحدّث كل الشاشات.',
  'data_sources.pitch.rest': 'أي API بصيغة JSON: طوابير التذاكر، ولوحات المبيعات، والمستشعرات، ونظامك الخاص.',
  'data_sources.pitch.ical': 'حالة الغرف وجداول الأعمال والمواعيد من تقاويم Google أو Outlook أو iCloud.',
  'data_sources.pitch.weather': 'الطقس الحالي وتوقعات الأسبوع لأي مدينة، دون حساب أو مفتاح.',
  'data_sources.pitch.table': 'اكتب البيانات أو الصقها هنا مباشرة. دون حساب ودون تعقيد.',
  'data_sources.pitch.csv': 'ملفات مصدّرة من Excel Online أو Airtable أو نقاط البيع أو تقارير ERP.',
  'data_sources.pitch.rss': 'عناوين من مواقع الأخبار والمدونات وصفحات الحالة.',
  'data_sources.pitch.plugin': 'توفّره إضافة مثبتة.',
  'data_sources.empty_title2': 'اجعل شاشاتك حية',
  'data_sources.empty_desc2': 'اربط البيانات مرة واحدة وستبقى كل شريحة تعرضها محدّثة بنفسها، دون إعادة نشر ودون أن يعدّل أحد الشرائح في السابعة صباحًا.',
  'data_sources.how1': 'اربط مصدرًا واختبره، وسترى القيم الفعلية فورًا.',
  'data_sources.how2': 'انسخ متغيرًا مثل {{ds:menu.latte_price}} إلى شريحة.',
  'data_sources.how3': 'غيّر المصدر، وستتحدّث الشاشات عند التحديث التالي.',
  'data_sources.just_now': 'الآن',
  'data_sources.min_ago': 'قبل {n} د',

  // ---- alerts ----
  'alerts.ago_m': 'قبل {n} د',

  // ---- capf ----
  'capf.ago_m': 'قبل {n} د',

  // ---- platform ----
  'platform.att.ago_min': 'قبل {n} د',

  // ---- sitecache ----
  'sitecache.ago_m': 'قبل {n} د',

  // ---- sv ----
  'sv.ago_m': 'قبل {n} د',

  // ---- data_sources ----
  'data_sources.hr_ago': 'قبل {n} س',

  // ---- alerts ----
  'alerts.ago_h': 'قبل {n} س',

  // ---- capf ----
  'capf.ago_h': 'قبل {n} س',

  // ---- platform ----
  'platform.att.ago_h': 'قبل {n} س',

  // ---- sitecache ----
  'sitecache.ago_h': 'قبل {n} س',

  // ---- sv ----
  'sv.ago_h': 'قبل {n} س',

  // ---- data_sources ----
  'data_sources.summary_table': 'جدول مدخل يدويًا، الصفوف {r} × الأعمدة {c}',
  'data_sources.last_sync_label2': 'آخر مزامنة',

  // ---- servers ----
  'servers.col.last_sync': 'آخر مزامنة',

  // ---- sitecache ----
  'sitecache.last_sync': 'آخر مزامنة',

  // ---- data_sources ----
  'data_sources.variables_n': 'المتغيرات ({n})',
  'data_sources.hl_latest': 'الأحدث',
  'data_sources.hl_rows': 'الصفوف {n}',
  'data_sources.no_data_yet': 'لا توجد بيانات بعد: المزامنة الأولى ما زالت جارية أو أنها فشلت. جرّب "المزامنة الآن".',
  'data_sources.search_vars': 'البحث في المتغيرات ({n})…',
  'data_sources.tip_lookup': 'نصيحة: حدد عمودًا مفتاحيًا لتحصل الصفوف على أسماء ثابتة. يبقى {{ds:menu.latte_price}} على الصف الصحيح بعد فرز الجدول، بخلاف row3_price.',
  'data_sources.copy_tag': 'نسخ هذا الوسم',
  'data_sources.empty_value': '(فارغ)',

  // ---- player_debug ----
  'player_debug.empty': '(فارغ)',

  // ---- data_sources ----
  'data_sources.no_match': 'لا يوجد متغير مطابق.',
  'data_sources.more_vars': '{n} غيرها، ضيّق البحث لرؤيتها.',
  'data_sources.every_1': 'كل دقيقة',
  'data_sources.every_5': 'كل 5 دقائق',
  'data_sources.every_15': 'كل 15 دقيقة',
  'data_sources.every_30': 'كل 30 دقيقة',
  'data_sources.every_60': 'كل ساعة',
  'data_sources.secret_saved': '•••••••• محفوظ، اتركه فارغًا للإبقاء عليه',
  'data_sources.sheets_steps_title': 'اجعل الجدول قابلًا للقراءة (مرة واحدة):',
  'data_sources.sheets_step1': 'في Google Sheets انقر على "مشاركة".',
  'data_sources.sheets_step2': 'ضمن "الوصول العام" اختر "أي شخص لديه الرابط" ← مُشاهد.',
  'data_sources.sheets_step3': 'انسخ الرابط والصقه أدناه. افتح علامة التبويب التي تريدها أولًا، فالرابط يحفظها.',
  'data_sources.sheets_url': 'رابط الجدول',
  'data_sources.sheets_url_hint': 'رابط مشاركة، أو رابط "نشر على الويب"، أو معرّف الجدول فقط.',
  'data_sources.sheets_url_bad': 'هذا ليس رابط Google Sheets ‏(docs.google.com/spreadsheets/…).',
  'data_sources.sheets_url_ok': '✓ تم التعرف على جدول Google، وستُقرأ علامة التبويب الأولى.',
  'data_sources.sheets_url_ok_gid': '✓ تم التعرف على جدول Google، علامة التبويب ‎#{gid} من الرابط.',
  'data_sources.sheets_url_published': '✓ تم التعرف على جدول منشور على الويب.',
  'data_sources.sheets_tab': 'اسم علامة التبويب (اختياري)',
  'data_sources.sheets_tab_ph': 'مثال: Menu، ويحل محل علامة التبويب في الرابط',
  'data_sources.sheets_range': 'النطاق (اختياري)',
  'data_sources.method': 'الطريقة',
  'data_sources.api_url': 'عنوان الخدمة',
  'data_sources.body': 'نص الطلب (JSON)',
  'data_sources.body_hint': 'يُرسل مع Content-Type: application/json.',
  'data_sources.auth': 'المصادقة',
  'data_sources.auth_bearer': 'رمز Bearer',

  // ---- social ----
  'social.f_bearer': 'رمز Bearer',

  // ---- data_sources ----
  'data_sources.auth_header': 'ترويسة مفتاح API',
  'data_sources.auth_basic': 'اسم المستخدم وكلمة المرور',
  'data_sources.token': 'الرمز',

  // ---- bi ----
  'bi.check_token': 'الرمز',

  // ---- sitecache ----
  'sitecache.setup_token': 'الرمز',

  // ---- data_sources ----
  'data_sources.header_name': 'اسم الترويسة',
  'data_sources.header_value': 'المفتاح',

  // ---- enroll ----
  'enroll.col_key': 'المفتاح',

  // ---- data_sources ----
  'data_sources.username': 'اسم المستخدم',

  // ---- migrate ----
  'migrate.field.username': 'اسم المستخدم',

  // ---- onvif ----
  'onvif.username_label': 'اسم المستخدم',

  // ---- data_sources ----
  'data_sources.secret_note': '🔒 يُحفظ مشفّرًا على الخادم، ولا يظهر مرة أخرى ولا يُرسل إلى الشاشات أبدًا. يُستخدم لهذا العنوان فقط.',
  'data_sources.json_path': 'مسار البيانات (اختياري)',
  'data_sources.json_path_hint': 'موضع البيانات في الاستجابة، مثل data.items أو results[0]. اختبر أولًا لرؤية الاستجابة.',
  'data_sources.format': 'صيغة الاستجابة',
  'data_sources.format_auto': 'اكتشاف تلقائي',
  'data_sources.delim_auto': 'اكتشاف تلقائي',
  'data_sources.csv_url': 'رابط ملف CSV',
  'data_sources.csv_url_hint': 'رابط تنزيل مباشر. لـ OneDrive أو SharePoint أضف ‎?download=1.',
  'data_sources.delimiter': 'الفاصل',
  'data_sources.delim_comma': 'فاصلة ( , )',
  'data_sources.delim_semicolon': 'فاصلة منقوطة ( ; )، للأرقام ذات الفاصلة العشرية',
  'data_sources.delim_tab': 'Tab',
  'data_sources.delim_pipe': 'خط عمودي ( | )',
  'data_sources.feed_url_hint': 'RSS أو Atom. توفّرها معظم المواقع على ‎/feed أو ‎/rss، وصفحات الحالة على ‎/history.rss.',
  'data_sources.max_items': 'العناصر',

  // ---- a11y ----
  'a11y.part.item': 'العناصر',

  // ---- data_sources ----
  'data_sources.summary_chars': 'طول الملخص',
  'data_sources.language_label2': 'لغة التاريخ',
  'data_sources.table_hint': 'اكتب البيانات، أو الصق جزءًا منسوخًا من Excel أو Google Sheets في أي خلية. يضيف Enter صفًا.',
  'data_sources.add_row': '+ صف',
  'data_sources.add_col': '+ عمود',
  'data_sources.grid_size': 'الصفوف {r} × الأعمدة {c}',
  'data_sources.table_col_item': 'الصنف',

  // ---- menu ----
  'menu.item_name': 'الصنف',

  // ---- data_sources ----
  'data_sources.table_col_price': 'السعر',

  // ---- signs ----
  'signs.tpl.specials.row_value': 'السعر',

  // ---- data_sources ----
  'data_sources.column_n': 'العمود {n}',
  'data_sources.remove_col': 'إزالة العمود',
  'data_sources.remove_row': 'إزالة الصف',
  'data_sources.cell_label': 'الصف {r}، {c}',
  'data_sources.key_none': 'بلا، استخدام أرقام الصفوف',
  'data_sources.table_need_col': 'سمِّ عمودًا واحدًا على الأقل.',
  'data_sources.table_options': 'الصفوف والعمود المفتاحي والتحديث',
  'data_sources.key_column': 'العمود المفتاحي (موصى به)',
  'data_sources.key_column_ph': 'مثال: Item، اختبر أولًا ثم انقر على عمود',
  'data_sources.key_column_hint': 'يسمّي كل صف بقيمة هذا العمود: {a} بدلًا من {b}.',
  'data_sources.shape': 'معاملة البيانات كـ',
  'data_sources.shape_auto': 'تلقائي (تصبح القوائم جداول)',
  'data_sources.shape_table': 'جدول (قائمة سجلات)',
  'data_sources.shape_object': 'كائن (حقول منفصلة)',
  'data_sources.max_rows': 'عدد الصفوف المستوردة',
  'data_sources.header_row': 'الصف الأول عناوين',
  'data_sources.back': 'العودة إلى كل الموصلات',
  'data_sources.test_btn2': 'اختبار ومعاينة',
  'data_sources.save_connect': 'حفظ وربط',
  'data_sources.gallery_sub': 'أين توجد البيانات؟ يمكنك ربط أكثر من مصدر.',
  'data_sources.edit_named': 'تعديل "{name}"',

  // ---- storage ----
  'storage.form.edit_title': 'تعديل "{name}"',

  // ---- data_sources ----
  'data_sources.name_ph.sheets': 'مثال: قائمة المقهى',
  'data_sources.name_ph.rest': 'مثال: طابور الدعم',
  'data_sources.name_ph.csv': 'مثال: المبيعات اليومية',
  'data_sources.name_ph.rss': 'مثال: أخبار الشركة',
  'data_sources.name_ph.table': 'مثال: عروض اليوم',
  'data_sources.name_ph.weather': 'مثال: طقس القاهرة',
  'data_sources.name_ph.ical': 'مثال: قاعة أطلس',
  'data_sources.fill_required2': 'املأ الحقول المطلوبة.',
  'data_sources.url_required': 'أدخل العنوان أولًا.',
  'data_sources.name_required': 'أعطِ المصدر اسمًا.',
  'data_sources.test_failed2': 'تعذّر الاتصال',
  'data_sources.test_ok_vars': '✓ تم الاتصال، المتغيرات الجاهزة للاستخدام: {n}.',
  'data_sources.test_ok_rows': '✓ تم الاتصال: الصفوف {rows} × الأعمدة {cols}، والمتغيرات {n}.',
  'data_sources.test_ok_feed': '✓ تم الاتصال بـ "{title}"، العناصر: {n}.',
  'data_sources.sample_title': 'الصفوف الأولى',
  'data_sources.pick_key': 'انقر على عمود لاستخدامه مفتاحًا',
  'data_sources.use_as_key': 'استخدام هذا العمود مفتاحًا',
  'data_sources.key_set': 'العمود المفتاحي الآن "{col}"',
  'data_sources.raw_title': 'ما أعاده API',
  'data_sources.vars_title': 'المتغيرات، انقر للنسخ',
  'data_sources.saved_ok': 'تم حفظ مصدر البيانات',
  'data_sources.copy_as': 'انقر على مفتاح لنسخه بصيغة {tag}.',
  'data_sources.slug_used_as': 'يُستخدم في الشرائح بصيغة {tag}',
  'data_sources.kind.square': 'Square',
  'data_sources.kind.shopify': 'Shopify',
  'data_sources.pitch.square': 'أصنافك في Square كقائمة طعام: تتحدّث الأسعار والأصناف النافدة على الشاشات تلقائيًا.',
  'data_sources.pitch.shopify': 'منتجات متجرك على Shopify كقائمة أو لوحة أسعار، متوافقة دائمًا مع المتجر.',
  'data_sources.name_ph.square': 'مثال: قائمة المقهى (Square)',
  'data_sources.name_ph.shopify': 'مثال: أسعار المتجر',
  'data_sources.status_failed': 'فشل',

  // ---- wifi ----
  'wifi.status.failed': 'فشل',

  // ---- trust ----
  'trust.exp.status.failed': 'فشل',

  // ---- migrate ----
  'migrate.status.failed': 'فشل',

  // ---- data_sources ----
  'data_sources.slug_rewrite_confirm': 'تستخدم الشرائح أو الأدوات ({n}) وسوم {old}. تغيير المعرّف يحدّثها إلى {new}. هل تريد المتابعة؟',
  'data_sources.saved_rewritten': 'تم حفظ مصدر البيانات وتحديث الوسوم في الشرائح أو الأدوات ({n})',
  'data_sources.images_line': 'صور الشرائح من هذا المصدر: {n}.',
  'data_sources.images_warn': 'تعذّر جلب بعضها، فبقيت على آخر صورة سليمة:',
  'data_sources.images_running': 'جارٍ جلب صور الشرائح في الخلفية. تتحدّث الشاشات عند وصولها.',
  'data_sources.kind.homeassistant': 'Home Assistant',
  'data_sources.pitch.homeassistant': 'اعرض حالة بعض عناصر Home Assistant على شاشاتك: حرارة المطبخ، والطقس، ومن في المنزل، وما يُشغَّل الآن. للقراءة فقط.',
  'data_sources.name_ph.homeassistant': 'مثال: المنزل',

  // ---- alerts ----
  'alerts.new': 'إضافة قناة تنبيه',
  'alerts.empty': 'لا توجد قنوات تنبيه بعد.',
  'alerts.owner_note': 'يصل إلى مالك كل شاشة أيضًا بريد عند انقطاع اتصالها، ما لم يوقف تنبيهات البريد من الإعدادات.',
  'alerts.kind.slack': 'Slack',
  'alerts.kind.teams': 'Microsoft Teams',
  'alerts.kind.pagerduty': 'PagerDuty',
  'alerts.kind.webhook': 'Webhook',
  'alerts.ev.device_online': 'عودة الاتصال',
  'alerts.summary': 'يرسل: {events} (بعد {n} د) · {scope}',
  'alerts.scope.workspace': 'كل شاشات مساحة العمل هذه',

  // ---- capf ----
  'capf.scope.workspace': 'كل شاشات مساحة العمل هذه',

  // ---- alerts ----
  'alerts.scope.group': 'شاشات هذه المجموعات',

  // ---- capf ----
  'capf.scope.group': 'شاشات هذه المجموعات',

  // ---- alerts ----
  'alerts.scope.device': 'هذه الشاشات',

  // ---- capf ----
  'capf.scope.device': 'هذه الشاشات',

  // ---- alerts ----
  'alerts.scope_all_hint_one': 'الشاشة الوحيدة هنا، وأي شاشة تُضاف لاحقًا.',
  'alerts.scope_all_hint_other': 'كل الشاشات هنا ({n})، وأي شاشة تُضاف لاحقًا.',
  'alerts.scope_all_hint_two': 'الشاشتان هنا، وأي شاشة تُضاف لاحقًا.',
  'alerts.scope_required': 'اختر مجموعة أو شاشة واحدة على الأقل.',

  // ---- capf ----
  'capf.scope_required': 'اختر مجموعة أو شاشة واحدة على الأقل.',

  // ---- alerts ----
  'alerts.last_sent': 'آخر إرسال {when}',
  'alerts.ago_d': 'قبل {n} ي',

  // ---- platform ----
  'platform.att.ago_d': 'قبل {n} ي',

  // ---- sitecache ----
  'sitecache.ago_d': 'قبل {n} ي',

  // ---- sv ----
  'sv.ago_d': 'قبل {n} ي',

  // ---- alerts ----
  'alerts.pd_key': 'مفتاح التكامل {hint}',
  'alerts.send_test': 'إرسال رسالة اختبار',
  'alerts.test_sent': 'أُرسلت رسالة الاختبار',
  'alerts.confirm_delete': 'هل تريد حذف قناة التنبيه "{name}"؟',
  'alerts.deleted': 'تم حذف قناة التنبيه',
  'alerts.saved': 'تم حفظ قناة التنبيه',
  'alerts.f.kind': 'الإرسال إلى',
  'alerts.f.name_ph': 'فريق التشغيل',
  'alerts.f.emails': 'عناوين البريد الإلكتروني',
  'alerts.f.url_slack': 'رابط Webhook الوارد في Slack',
  'alerts.f.url_slack_hint': 'في Slack: ‏Apps ← Incoming Webhooks ← الإضافة إلى قناة، ثم انسخ رابط webhook.',
  'alerts.f.url_teams': 'رابط Webhook لسير عمل Teams',
  'alerts.f.url_teams_hint': 'في Teams: زر ⋯ في القناة ← Workflows ← "Post to a channel when a webhook request is received"، ثم انسخ الرابط.',
  'alerts.f.url_webhook': 'رابط Webhook',
  'alerts.f.url_webhook_hint': 'نرسل طلب POST بصيغة JSON: ‏event, title, message, device, workspace, url, sent_at.',
  'alerts.f.secret': 'مفتاح التوقيع (اختياري)',
  'alerts.f.secret_hint': 'يوقّع كل طلب: X-ScreenTinker-Signature = sha256 HMAC of "<X-ScreenTinker-Timestamp>.<body>".',
  'alerts.f.pd_key': 'مفتاح تكامل PagerDuty',
  'alerts.f.pd_hint': 'من خدمة في PagerDuty: ‏Integrations ← Events API v2. تُغلق الحوادث تلقائيًا عند عودة الشاشة.',
  'alerts.kind.telegram': 'Telegram',
  'alerts.tg_target': 'المحادثة {chat} · رمز البوت {hint}',
  'alerts.f.tg_token': 'رمز بوت Telegram',
  'alerts.f.tg_chat': 'معرّف المحادثة',
  'alerts.f.tg_hint': 'أنشئ بوتًا عبر @BotFather وانسخ رمزه. أضف البوت إلى مجموعتك أو قناتك (في القناة كمسؤول). لمعرفة معرّف المحادثة، أرسل رسالة فيها وافتح api.telegram.org/bot<token>/getUpdates: المعرّف هو قيمة "id" للمحادثة (يبدأ في المجموعات بـ - وفي القنوات بـ ‎-100). يمكن للقناة العامة استخدام @username الخاص بها.',
  'alerts.f.tg_silent': 'إرسال الأخبار الجيدة بصمت (عودة الاتصال، سلامة الشاشة): المشكلات وحدها تصدر صوتًا',
  'alerts.f.keep_hint': 'اتركه فارغًا للإبقاء على الحالي.',
  'alerts.f.events': 'الإرسال عندما',
  'alerts.f.ev_off': 'تبقى شاشة غير متصلة لمدة',
  'alerts.f.minutes': 'دقيقة',

  // ---- corp ----
  'corp.settings.minutes': 'دقيقة',

  // ---- alerts ----
  'alerts.f.ev_on': 'تعود إلى الاتصال (بعد تنبيه بالانقطاع)',
  'alerts.f.scope': 'لـ',

  // ---- report ----
  'report.uptime.col.for': 'لـ',

  // ---- os_risk ----
  'os_risk.snooze.for': 'لـ',

  // ---- alerts ----
  'alerts.f.ev_screen_problem': 'تكون شاشة متصلة لكن فيها مشكلة (فارغة، أو متجمدة، أو محتوى خاطئ، أو مطفأة)',
  'alerts.f.ev_screen_ok': 'تعود تلك الشاشة إلى عرض محتواها',
  'alerts.ev.screen_problem': 'مشكلات الشاشة',
  'alerts.ev.screen_ok': 'تعافي الشاشة',

  // ---- report ----
  'report.title': 'التقارير',
  'report.subtitle': 'تحليلات إثبات العرض ومدة تشغيل الأجهزة',
  'report.export_csv': 'تصدير CSV',

  // ---- energy ----
  'energy.export_csv': 'تصدير CSV',

  // ---- platform ----
  'platform.cleanup.export': 'تصدير CSV',

  // ---- corp ----
  'corp.slots.csv': 'تصدير CSV',

  // ---- report ----
  'report.all_devices': 'كل الأجهزة',
  'report.start_date': 'تاريخ البداية',
  'report.end_date': 'تاريخ النهاية',
  'report.load_report': 'عرض التقرير',
  'report.select_range': 'اختر نطاقًا من التواريخ وانقر على "عرض التقرير"',
  'report.history_on_primary': 'سجل العرض محفوظ على الخادم الأساسي. في هذا الخادم نسخة من مساحة العمل دون سجل العرض، لذا تظهر التقارير هنا فارغة. افتح التقارير على الخادم الأساسي.',
  'report.error': 'خطأ',

  // ---- admin ----
  'admin.plugins.error': 'خطأ',

  // ---- a11y ----
  'a11y.sev.error': 'خطأ',

  // ---- report ----
  'report.total_plays': 'إجمالي مرات العرض',
  'report.total_hours': 'إجمالي الساعات',
  'report.col.total_hours': 'إجمالي الساعات',
  'report.unique_content': 'المحتوى المختلف',
  'report.active_devices': 'الأجهزة النشطة',
  'report.avg_duration': 'متوسط المدة',
  'report.plays_per_day': 'مرات العرض في اليوم',
  'report.plays_by_hour': 'مرات العرض حسب الساعة',
  'report.top_content': 'المحتوى الأكثر عرضًا',
  'report.by_device': 'حسب الجهاز',
  'report.col.plays': 'مرات العرض',

  // ---- trigger ----
  'trigger.target': 'يعرض',

  // ---- corp ----
  'corp.slots.plays': 'مرات العرض',

  // ---- audience ----
  'audience.plays': 'مرات العرض',

  // ---- report ----
  'report.col.completion': 'نسبة الاكتمال',
  'report.kiosk.title': 'الجلسات التفاعلية',
  'report.kiosk.hint': 'جلسات الزوار على صفحات الويب التفاعلية. المدة هي وقت التفاعل من أول لمسة إلى آخرها.',
  'report.kiosk.sessions': 'الجلسات',
  'report.kiosk.avg_length': 'متوسط المدة',
  'report.kiosk.avg_pages': 'الصفحات لكل جلسة',
  'report.kiosk.per_day': 'الجلسات في اليوم',
  'report.kiosk.col.widget': 'صفحة الويب',

  // ---- smart ----
  'smart.type.web': 'صفحة الويب',

  // ---- report ----
  'report.kiosk.col.per_active_day': 'لكل يوم نشط',
  'report.kiosk.col.errors': 'انتهت بخطأ',
  'report.kiosk.deleted_widget': '(صفحة ويب محذوفة)',
  'report.uptime.download_csv': 'تنزيل CSV',
  'report.uptime.building': 'جارٍ إعداد التقرير…',
  'report.uptime.nothing': 'لا يوجد ما يُعرض.',
  'report.uptime.coverage': 'التغطية',
  'report.uptime.incidents': 'الحوادث',
  'report.uptime.col.server': 'الخادم',

  // ---- servers ----
  'servers.col.server': 'الخادم',

  // ---- report ----
  'report.uptime.col.what': 'الحدث',
  'report.uptime.col.started': 'البداية',
  'report.uptime.still_down': 'ما زالت متوقفة',
  'report.uptime.no_incidents': 'لا حوادث في هذه الفترة.',
  'report.wall_leader_one': 'مرات عرض جدار الفيديو "{wall}" (شاشة واحدة)، تُحسب هنا مرة واحدة',
  'report.wall_leader_other': 'مرات عرض جدار الفيديو "{wall}" ({n} شاشة)، تُحسب هنا مرة واحدة',
  'report.wall_leader_two': 'مرات عرض جدار الفيديو "{wall}" (شاشتان)، تُحسب هنا مرة واحدة',
  'report.wall_leader_few': 'مرات عرض جدار الفيديو "{wall}" ({n} شاشات)، تُحسب هنا مرة واحدة',

  // ---- review ----
  'review.title': 'المراجعات',
  'review.sub_reviewer': 'أنت مراجع في مساحة العمل هذه. الموافقة تسجّل قرارك، أما النشر فخطوة منفصلة.',
  'review.sub_member': 'طلبات بانتظار مراجع. يمكنك سحب طلباتك.',
  'review.sub_off': 'لا تتطلب مساحة العمل هذه موافقة، فالنشر يظهر فورًا. يمكن لمسؤول مساحة العمل تغيير ذلك من صفحة الأعضاء.',
  'review.filter.all': 'الكل',

  // ---- creq ----
  'creq.status.all': 'الكل',

  // ---- mixer ----
  'mixer.all': 'الكل',

  // ---- review ----
  'review.filter.mine': 'طلباتي',
  'review.pick_hint': 'اختر طلبًا لترى ما تغيّر وتعاينه وتقرر.',
  'review.empty': 'لا يوجد ما يحتاج إلى مراجعة.',
  'review.type.slide_deck': 'عرض شرائح',
  'review.status.submitted': 'بانتظار المراجعة',
  'review.status.approved': 'تمت الموافقة',

  // ---- creq ----
  'creq.state.approved': 'تمت الموافقة',

  // ---- review ----
  'review.status.changes_requested': 'طُلبت تغييرات',
  'review.status.withdrawn': 'مسحوب',

  // ---- creq ----
  'creq.status.cancelled': 'مسحوب',
  'creq.state.cancelled': 'مسحوب',

  // ---- review ----
  'review.status.superseded': 'حل محله طلب أحدث',
  'review.affects': 'يؤثر الآن في الشاشات: {n}',
  'review.submitted_by': 'أرسله {who} في {when}',
  'review.status_line': 'الحالة: {status}',
  'review.comment_label': 'تعليق',

  // ---- mixer ----
  'mixer.gfx.comment': 'تعليق',

  // ---- review ----
  'review.otd_pool_title': 'الصور التي قد تعرضها قائمة "في مثل هذا اليوم" هذه',
  'review.otd_pool_line': 'الموافقة هنا تشمل كل صورة وفيديو يمكن أن تختاره هذه القواعد، لا صور اليوم فقط: {total} الآن، ويُعرض كل منها في يومه من الآن فصاعدًا دون مراجعة أخرى. الجديد منها منذ آخر إصدار موافق عليه {added} (كلها في المراجعة الأولى):',
  'review.otd_pool_line_total': 'الموافقة هنا تشمل كل صورة وفيديو يمكن أن تختاره هذه القواعد، لا صور اليوم فقط: {total} الآن، ويُعرض كل منها في يومه من الآن فصاعدًا دون مراجعة أخرى.',
  'review.otd_pool_line_added': 'سمحت هذه الموافقة بعرض صور وفيديوهات إضافية ({added}) في أيامها دون مراجعة أخرى:',
  'review.otd_pool_more': 'و{n} غيرها',
  'review.changes_since_live': 'التغييرات عن النسخة المعروضة',
  'review.first_release': 'لم يُنشر هذا العنصر من قبل، فكل ما فيه جديد.',
  'review.request_changes': 'طلب تغييرات',
  'review.publish_approved': 'نشر النسخة الموافق عليها',
  'review.withdraw': 'سحب',

  // ---- support ----
  'support.cancel_request': 'سحب',

  // ---- review ----
  'review.submit': 'إرسال للمراجعة',
  'review.resubmit': 'إعادة الإرسال للمراجعة',
  'review.publish_draft': 'نشر المسودة',
  'review.discard_draft': 'تجاهل المسودة',
  'review.discard_confirm': 'هل تريد تجاهل المسودة؟ لا تتأثر النسخة المعروضة.',
  'review.submit_note_prompt': 'ملاحظة للمراجع (اختياري):',
  'review.approve_comment_prompt': 'تعليق (اختياري):',
  'review.changes_comment_prompt': 'أخبر صاحب الطلب بما يجب تغييره:',
  'review.self_approval_note': 'لا يمكنك الموافقة على هذا لأنك أرسلته أو أجريت تغييرات فيه. يجب أن يقرر مراجع آخر.',
  'review.state.awaiting': 'بانتظار المراجعة. أي تعديل جديد يحتاج إلى إرسال جديد.',
  'review.state.changes_requested': 'طُلبت تغييرات: {comment}',
  'review.state.approved': 'تمت الموافقة. النشر خطوة منفصلة.',
  'review.state.draft_pending': 'مسودة غير منشورة. تواصل الشاشات عرض النسخة الحالية.',
  'review.toast.submitted': 'أُرسل للمراجعة.',
  'review.toast.withdrawn': 'تم سحب الطلب.',
  'review.toast.approved': 'تمت الموافقة. يظهر على الشاشات عند نشره.',
  'review.toast.changes_requested': 'طُلبت التغييرات.',
  'review.toast.published': 'تم النشر.',

  // ---- corp ----
  'corp.dev.published': 'تم النشر.',

  // ---- review ----
  'review.toast.discarded': 'تم تجاهل المسودة.',
  'review.toast.saved_as_draft': 'حُفظ كمسودة. تواصل الشاشات عرض النسخة الحالية حتى تُراجع المسودة وتُنشر.',
  'review.banner_submit_hint': 'تتطلب مساحة العمل هذه المراجعة: استخدم {submit} أدناه.',
  'review.field.description': 'الوصف',

  // ---- corp ----
  'corp.form.description': 'الوصف',

  // ---- a11y ----
  'a11y.part.description': 'الوصف',

  // ---- review ----
  'review.field.playback_order': 'ترتيب العرض',
  'review.no_value': '(بلا)',

  // ---- player_debug ----
  'player_debug.none': '(بلا)',

  // ---- review ----
  'review.schedule_blocks': 'الفترات الزمنية {n}',
  'review.request_from': 'طلب من {name} ({email})',

  // ---- creq ----
  'creq.from': 'طلب من {name} ({email})',

  // ---- review ----
  'review.request_when': 'الفترة المطلوبة من {start} إلى {end}',
  'review.request_where': 'على: {where}',
  'review.request_approve': 'الموافقة والنشر',

  // ---- creq ----
  'creq.approve': 'الموافقة والنشر',
  'creq.title': 'طلبات المحتوى',
  'creq.subtitle': 'شارك نموذجًا ليرسل من ليس لديهم حساب محتوى للشاشات. لا يظهر شيء مما يرسلونه حتى يوافق عليه أحد هنا.',
  'creq.tab.inbox': 'الوارد',
  'creq.tab.forms': 'نماذج الطلبات',
  'creq.status.approved': 'تمت الموافقة ولم يظهر بعد',
  'creq.status.rejected': 'مرفوض',
  'creq.pick_hint': 'اختر طلبًا لعرضه.',
  'creq.empty': 'لا توجد طلبات هنا.',
  'creq.sent': 'أُرسل {when} عبر "{form}"',
  'creq.verified.none': 'البريد غير موثّق',
  'creq.verified.email': 'البريد موثّق',
  'creq.verified.sso': 'دخل عبر تسجيل الدخول الموحّد',
  'creq.dates': 'التواريخ',
  'creq.pub.dates': 'التواريخ',

  // ---- signs ----
  'signs.field.dates': 'التواريخ',

  // ---- creq ----
  'creq.audience': 'الجمهور',

  // ---- audience ----
  'audience.title': 'الجمهور',

  // ---- creq ----
  'creq.reason': 'السبب',
  'creq.pub.reason': 'السبب',

  // ---- platform ----
  'platform.att.col_reason': 'السبب',

  // ---- support ----
  'support.col_reason': 'السبب',
  'support.issue_reason': 'السبب',

  // ---- creq ----
  'creq.where': 'مكان الظهور',
  'creq.screens': 'الشاشات الآن: {n}',
  'creq.approval_off_note': 'لا تتطلب مساحة العمل هذه المراجعة، لكن الطلبات من الخارج تحتاج دائمًا إلى موافقة، ويمكن لأي محرر منحها.',
  'creq.reject_prompt': 'ما سبب الرفض؟ سيراه مقدّم الطلب.',
  'creq.retry': 'النشر إلى الشاشات المتبقية',
  'creq.not_reviewer': 'بانتظار مراجع.',
  'creq.toast.approved': 'تمت الموافقة. سيظهر على الشاشات المختارة في تواريخه.',
  'creq.toast.partial': 'تمت الموافقة، لكن تعذّر تحديث بعض الشاشات. انظر التفاصيل.',
  'creq.toast.rejected': 'تم الرفض، وأُبلغ مقدّم الطلب بالسبب.',
  'creq.kind.web': 'روابط المواقع',
  'creq.form.web_help': 'يتيح للناس اقتراح صفحة ويب، وتُعرض بعد الموافقة كأداة صفحة ويب. اتركه متوقفًا ما لم تكن تريد ذلك.',
  'creq.form.web_domains': 'نطاقات المواقع المسموح بها (اختياري، تفصل بينها فواصل)',
  'creq.pub.send_what': 'ماذا تريد أن ترسل؟',
  'creq.pub.send_file': 'ملف',
  'creq.pub.send_web': 'رابط موقع',
  'creq.pub.url': 'عنوان الموقع',
  'creq.pub.url_hint': 'العنوان الكامل، ويبدأ بـ https://',
  'creq.pub.url_domains': 'المواقع المسموح بها فقط: {domains}',
  'creq.pub.err_url': 'أدخل عنوان موقع يبدأ بـ https://',
  'creq.pub.err_url_not_allowed': 'عنوان الموقع هذا غير مسموح به هنا.',
  'creq.website': 'الموقع',
  'creq.open_website': 'فتح الموقع في علامة تبويب جديدة',
  'creq.website_review_hint': 'راجع الصفحة قبل الموافقة. تعرضها الشاشات مباشرة، فقد تتغير بعد موافقتك.',
  'creq.form.new': 'نموذج طلب جديد',
  'creq.form.edit': 'تعديل نموذج الطلب',
  'creq.form.empty': 'لا توجد نماذج طلبات بعد. أنشئ واحدًا وشارك رابطه.',
  'creq.form.copy': 'نسخ الرابط',
  'creq.pub.copy_link': 'نسخ الرابط',

  // ---- imp ----
  'imp.copy_link': 'نسخ الرابط',
  'imp.server.copy_link': 'نسخ الرابط',

  // ---- mixer ----
  'mixer.guest_copy_short': 'نسخ الرابط',

  // ---- creq ----
  'creq.form.counts': '{pending} بالانتظار · المجموع {total}',
  'creq.form.rotate': 'رابط جديد',
  'creq.form.rotate_confirm': 'هل تريد إنشاء رابط جديد؟ يتوقف الحالي عن العمل فورًا.',
  'creq.form.rotated': 'تم إنشاء رابط جديد. شاركه من جديد.',
  'creq.form.delete_confirm': 'هل تريد حذف "{title}"؟ تحتفظ الطلبات المرسلة بروابط حالتها.',
  'creq.form.saved': 'تم حفظ نموذج الطلب',
  'creq.form.status_paused': 'متوقف مؤقتًا',
  'creq.form.status_closed': 'مغلق',
  'creq.form.access_link': 'أي شخص لديه الرابط',
  'creq.form.access_email': 'بريد من النطاقات المسموح بها (يُوثَّق برمز)',
  'creq.form.access_sso': 'تسجيل الدخول الموحّد لمؤسستك',
  'creq.form.access_link_help': 'الرابط هو المفتاح. تُقبل الأسماء والعناوين كما هي.',
  'creq.form.access_email_help': 'يُدخل الشخص بريدًا من أحد النطاقات أدناه ويؤكد رمزًا يُرسل إليه.',
  'creq.form.access_email_off': 'يتطلب إرسال البريد، وهو غير مضبوط على هذا الخادم.',
  'creq.form.access_sso_help': 'يسجّل الأشخاص الدخول عبر مزوّد الهوية لمؤسستك، دون إنشاء حسابات لهم.',
  'creq.form.access_sso_off': 'يتطلب تسجيل الدخول الموحّد مع نطاق موثّق (الإعدادات، تسجيل الدخول الموحّد).',
  'creq.form.access': 'من يمكنه استخدام الرابط',
  'creq.form.domains': 'نطاقات البريد المسموح بها (تفصل بينها فواصل)',
  'creq.form.intro_label': 'المقدمة (تظهر في النموذج)',
  'creq.form.targets': 'وجهات الطلبات',
  'creq.form.targets_help': 'أعطِ كل مكان اسمًا واضحًا، فلا يرى مقدّمو الطلبات سوى الأسماء. الشاشة أو المجموعة ترسل الطلبات إلى قائمة التشغيل التي تعرضها الآن.',
  'creq.form.target_label': 'الاسم الذي يراه الناس',
  'creq.form.target_pick': 'اختر شاشة أو مجموعة أو قائمة تشغيل',
  'creq.form.add_target': 'إضافة مكان',
  'creq.form.fields': 'أسئلة إضافية',
  'creq.form.field_optional': 'اختياري',
  'creq.form.field_required': 'مطلوب',
  'creq.form.files': 'شروط الملفات',
  'creq.form.max_mb': 'أكبر حجم للملف (ميجابايت)',
  'creq.form.min_width': 'أقل عرض (px)',
  'creq.form.min_height': 'أقل ارتفاع (px)',
  'creq.form.aspect_any': 'أي شكل',
  'creq.form.max_video': 'أطول فيديو (بالثواني، 0 = دون حد)',
  'creq.form.timing': 'المواعيد والحدود',
  'creq.form.lead_days': 'مهلة الإشعار المطلوبة (بالأيام)',
  'creq.form.max_window': 'أطول مدة عرض (بالأيام)',
  'creq.form.duration': 'مدة ظهور الصورة (بالثواني)',
  'creq.form.quota': 'عدد الطلبات في اليوم',
  'creq.form.folder': 'حفظ الملفات في المجلد',
  'creq.form.folder_root': 'المكتبة (المستوى الرئيسي)',
  'creq.state.pending': 'بانتظار المراجعة',
  'creq.state.scheduled': 'تمت الموافقة وحُدد الموعد',
  'creq.state.live': 'على الشاشات الآن',
  'creq.state.ended': 'انتهى',

  // ---- admin ----
  'admin.promo.status_expired': 'انتهى',

  // ---- creq ----
  'creq.state.rejected': 'لم تتم الموافقة',
  'creq.pub.status_explain.pending': 'سيراجع أحد طلبك قبل أن يظهر على الشاشات.',
  'creq.pub.status_explain.approved': 'تمت الموافقة على طلبك، ويجري الآن وضعه على الشاشات.',
  'creq.pub.status_explain.scheduled': 'تمت الموافقة على طلبك، وسيظهر من تاريخ البداية.',
  'creq.pub.status_explain.live': 'طلبك معروض على الشاشات الآن.',
  'creq.pub.status_explain.ended': 'انتهت مدة عرض طلبك.',
  'creq.pub.status_explain.rejected': 'لم تتم الموافقة على طلبك.',
  'creq.pub.status_explain.cancelled': 'تم سحب هذا الطلب.',
  'creq.pub.powered': 'نموذج طلب عرض على الشاشات',
  'creq.pub.err_generic': 'حدث خطأ. حاول من جديد.',

  // ---- queue ----
  'queue.pub.err': 'حدث خطأ. حاول من جديد.',

  // ---- curbside ----
  'curbside.pub.err': 'حدث خطأ. حاول من جديد.',

  // ---- creq ----
  'creq.pub.err_rate': 'محاولات كثيرة. انتظر بضع دقائق ثم حاول من جديد.',
  'creq.pub.err_ticket': 'انتهت جلستك. ابدأ من جديد.',
  'creq.pub.err_markup': 'استخدم نصًا عاديًا فقط دون HTML.',
  'creq.pub.err_quota': 'بلغ هذا النموذج حدّه لهذا اليوم. حاول غدًا.',
  'creq.pub.err_type': 'هذا النوع من الملفات غير مقبول هنا.',
  'creq.pub.err_code': 'الرمز غير صحيح أو انتهت صلاحيته.',
  'creq.pub.err_domain': 'استخدم بريدًا من أحد النطاقات المسموح بها.',
  'creq.pub.err_too_small': 'أبعاد الملف {width}x{height}، ويجب ألا تقل عن {min_width}x{min_height}.',
  'creq.pub.err_aspect': 'أبعاد الملف {width}x{height}، ويجب أن يكون بشكل {aspect}.',
  'creq.pub.err_too_long': 'مدة الفيديو {seconds} ثانية، والحد الأقصى في هذا النموذج {max}.',
  'creq.pub.err_lead': 'تحتاج الطلبات إلى مهلة أطول. أقرب تاريخ بداية هو {earliest_start}.',
  'creq.pub.err_window': 'أقصى مدة لعرض الطلب بالأيام: {max_days}.',
  'creq.pub.err_unreadable': 'تعذّرت قراءة الملف. صدّره من جديد بصيغة JPEG أو PNG أو MP4 عادية.',
  'creq.pub.err_targets': 'اختر من الأماكن المذكورة.',
  'creq.pub.err_storage': 'لا توجد مساحة للملف الآن. أبلغ المسؤولين عن الشاشات.',
  'creq.pub.err_who': 'أدخل اسمك وبريدك الإلكتروني.',
  'creq.pub.err_title': 'اذكر ما هذا.',
  'creq.pub.err_targets_none': 'اختر مكان الظهور.',
  'creq.pub.err_dates': 'اختر تاريخ البداية وتاريخ النهاية.',
  'creq.pub.err_file': 'اختر ملفًا.',
  'creq.pub.not_found_title': 'النموذج غير موجود',
  'creq.pub.not_found': 'نموذج الطلب هذا غير موجود أو تغيّر رابطه. اطلب رابطًا جديدًا ممن أعطاك هذا.',
  'creq.pub.paused': 'هذا النموذج متوقف مؤقتًا ولا يستقبل طلبات الآن.',
  'creq.pub.closed': 'هذا النموذج مغلق.',
  'creq.pub.who_title': 'معلوماتك',
  'creq.pub.name': 'اسمك',
  'creq.pub.email': 'بريدك الإلكتروني',
  'creq.pub.email_domains': 'استخدم بريدك على {domains}.',
  'creq.pub.email_unavailable': 'لا يستطيع هذا النموذج إرسال الرموز الآن. حاول لاحقًا.',
  'creq.pub.send_code': 'أرسل إليّ رمزًا',
  'creq.pub.verify': 'تحقق',

  // ---- sso ----
  'sso.verify_now': 'تحقق',

  // ---- creq ----
  'creq.pub.code_hint': 'ستة أرقام تصل إلى بريدك، وتنتهي صلاحيتها خلال 15 دقيقة.',
  'creq.pub.code_sent': 'أرسلنا رمزًا إلى {email}.',
  'creq.pub.sso_title': 'سجّل الدخول أولًا',
  'creq.pub.sso_body': 'هذا النموذج لأعضاء المؤسسة. سجّل الدخول بحسابك المعتاد، ولن يُنشأ حساب جديد.',
  'creq.pub.sso_button': 'تسجيل الدخول',
  'creq.pub.sso_unavailable': 'تسجيل الدخول غير متاح الآن.',
  'creq.pub.sso_failed': 'لم ينجح تسجيل الدخول ({reason}).',
  'creq.pub.request_title': 'طلبك',
  'creq.pub.signed_as': 'الإرسال باسم {name} ({email}).',
  'creq.pub.not_you': 'لست أنت؟',
  'creq.pub.what': 'ما هذا؟',
  'creq.pub.where_q': 'أين تريد أن يظهر؟',
  'creq.pub.start': 'أول يوم',
  'creq.pub.end': 'آخر يوم',
  'creq.pub.lead': 'مهلة الطلبات بالأيام: {n}. أقرب بداية ممكنة {date}.',
  'creq.pub.audience': 'لمن هذا؟',

  // ---- signs ----
  'signs.tpl.celebration.f.name': 'لمن هذا؟',

  // ---- creq ----
  'creq.pub.notes': 'هل هناك شيء آخر يجب أن نعرفه؟',
  'creq.pub.optional': 'اختياري',
  'creq.pub.file': 'الملف',
  'creq.pub.or': ' أو ',
  'creq.pub.rule_size': 'حتى {mb} ميجابايت',
  'creq.pub.rule_min': '‏{w} x {h} بكسل على الأقل',
  'creq.pub.rule_min_w': 'عرض لا يقل عن {w} بكسل',
  'creq.pub.rule_min_h': 'ارتفاع لا يقل عن {h} بكسل',
  'creq.pub.rule_aspect': 'شكل {aspect}',
  'creq.pub.rule_video': 'فيديوهات حتى {sec} ثانية',
  'creq.pub.submit': 'إرسال الطلب',
  'creq.pub.sending': 'جارٍ الإرسال…',

  // ---- servers ----
  'servers.sending': 'جارٍ الإرسال…',

  // ---- moveserver ----
  'moveserver.sending': 'جارٍ الإرسال…',

  // ---- creq ----
  'creq.pub.done_title': 'تم إرسال الطلب',
  'creq.pub.done_body': 'شكرًا لك. سيراجعه أحد قبل أن يظهر على الشاشات. رقمك المرجعي:',
  'creq.pub.status_link': 'رابط حالة طلبك',
  'creq.pub.status_link_hint': 'احتفظ بهذا الرابط: يعرض ما إذا تمت الموافقة على طلبك، وهو الطريق الوحيد للعودة إليه.',
  'creq.pub.copied': 'تم النسخ',

  // ---- queue ----
  'queue.dash.copied': 'تم النسخ',

  // ---- curbside ----
  'curbside.dash.copied': 'تم النسخ',

  // ---- auto ----
  'auto.copied': 'تم النسخ',

  // ---- enroll ----
  'enroll.copied': 'تم النسخ',

  // ---- scim ----
  'scim.copied': 'تم النسخ',

  // ---- imp ----
  'imp.copied': 'تم النسخ',

  // ---- creq ----
  'creq.pub.another': 'إرسال طلب آخر',
  'creq.pub.status_title': 'حالة الطلب',
  'creq.pub.status_missing': 'رابط الحالة هذا غير مكتمل. افتحه من جديد من الصفحة أو البريد الذي وصلك فيه.',
  'creq.pub.reference': 'الرقم المرجعي',
  'creq.pub.form': 'النموذج',
  'creq.pub.date_range': '{start} إلى {end}',
  'creq.pub.where': 'المكان',

  // ---- corp ----
  'corp.where.col_where': 'المكان',
  'corp.em.where': 'المكان',

  // ---- creq ----
  'creq.pub.sent': 'تاريخ الإرسال',

  // ---- wifi ----
  'wifi.status.sent': 'أُرسلت',

  // ---- platform ----
  'platform.traffic.col_out': 'المُرسل',

  // ---- creq ----
  'creq.pub.withdraw': 'سحب هذا الطلب',
  'creq.pub.withdraw_confirm': 'هل تريد سحب هذا الطلب؟ لن تتم مراجعته.',

  // ---- approval ----
  'approval.title': 'الموافقة على المحتوى',
  'approval.explain': 'عند التفعيل يحتاج نشر أي شيء في مساحة العمل هذه (قوائم التشغيل وعروض الشرائح والأدوات والتخطيطات والوسائط المستبدلة) إلى موافقة مراجع أولًا. لا تغيّر المسودات ما تعرضه الشاشات أبدًا. ويستمر عرض المحتوى الحالي دون حاجة إلى موافقة لاحقة.',
  'approval.toggle': 'طلب الموافقة قبل النشر',
  'approval.blocked_single_user': 'في مساحة العمل هذه عضو واحد فقط، فلا أحد يراجع عمل غيره. أضف محررًا أو مسؤولًا ثانيًا وعيّنه مراجعًا أولًا.',
  'approval.blocked_no_reviewer': 'عيّن مراجعًا واحدًا على الأقل أدناه قبل التفعيل.',
  'approval.on_effects': 'الموافقة مفعّلة. يرسل المحررون التغييرات، ويوافق عليها المراجعون أو يطلبون تعديلها، ثم تُنشر النسخة الموافق عليها. لا يمكن لأحد الموافقة على ما أرسله أو على ما يتضمن تغييرات من إعداده.',
  'approval.reviewers': 'المراجعون',
  'approval.reviewers_explain': 'لا يكون مراجعًا إلا مسؤولو مساحة العمل ومحرروها. إزالة وصول شخص تزيل قدرته على المراجعة فورًا.',
  'approval.no_eligible': 'لا يوجد أعضاء مؤهلون.',
  'approval.pending_count': 'الطلبات المعلّقة حاليًا: {n}.',
  'approval.enable_confirm': 'هل تريد تفعيل الموافقة؟ يستمر عرض المحتوى الحالي، ويحتاج النشر من الآن فصاعدًا إلى مراجع.',
  'approval.disable_confirm': 'هل تريد إيقاف الموافقة؟ ستُلغى الطلبات المعلّقة ({n}). لا يُنشر شيء تلقائيًا، وتبقى المسودات وسجلها، ويمكن للمحررين نشرها مباشرة بعد ذلك.',
  'approval.toast.saved': 'تم حفظ إعدادات الموافقة.',
  'approval.stranded_no_reviewer': 'الموافقة مطلوبة لكن لا أحد هنا يستطيع منحها: لم يعد لأي مراجع معيّن صلاحية تعديل أو إدارة. الطلبات المنتظرة: {n}. تواصل الشاشات عرض آخر ما تمت الموافقة عليه. حدد مراجعًا أدناه واحفظ، أو أوقف الموافقة.',
  'approval.stranded_single_user': 'الموافقة مطلوبة لكن عضوًا واحدًا فقط لديه صلاحية تعديل أو إدارة، فلا أحد يراجع تغييراته. أضف محررًا أو مسؤولًا ثانيًا وعيّنه مراجعًا، أو أوقف الموافقة. تواصل الشاشات عرض آخر ما تمت الموافقة عليه.',
  'approval.lapsed_reviewers': 'معيّنون لكن لم يعد بإمكانهم المراجعة (ليسوا محررين أو مسؤولين هنا): {names}',
  'approval.toast.left_without_reviewer': 'الموافقة على المحتوى مفعّلة ولا أحد يستطيع منحها الآن. عيّن مراجعًا من "الموافقة على المحتوى" أدناه، أو أوقفها.',
  'approval.banner.blocked': 'الموافقة على المحتوى مفعّلة، لكن لا أحد في مساحة العمل هذه يستطيع منحها. النشر متوقف.',
  'approval.banner.open': 'الحل من صفحة الأعضاء',

  // ---- history ----
  'history.button': 'السجل',
  'history.title': 'السجل: {name}',
  'history.pick_hint': 'اختر نسخة لمعاينتها، أو قارن نسختين لرؤية ما تغيّر. الاستعادة تنسخ النسخة إلى مسودة جديدة، ولا تتأثر النسخة المعروضة حتى تنشر.',
  'history.empty': 'لا توجد نسخ بعد. يسجّل أول حفظ نسخة.',
  'history.published_at': 'نُشرت {when}',
  'history.baseline_hint': 'سُجّلت من العنصر الموجود عند إضافة ميزة السجل',
  'history.actor_baseline': 'الحالة الموجودة',
  'history.actor_import': 'استيراد',
  'history.actor_mesh': 'مزامنة الشبكة',
  'history.actor_api': 'رمز API',

  // ---- migrate ----
  'migrate.field.token': 'رمز API',

  // ---- history ----
  'history.actor_system': 'النظام',
  'history.actor_unknown': 'كاتب غير معروف',
  'history.compare_selected': 'المقارنة من هنا',
  'history.compare_pick_second': 'اختر الآن النسخة التي تريد المقارنة بها.',
  'history.changes_vs': 'التغييرات مقارنة بـ {label}',
  'history.no_changes': 'لا فروق.',
  'history.reordered': 'تغيّر ترتيب العناصر.',
  'history.restore': 'استعادة',
  'history.restore_confirm': 'هل تريد استعادة النسخة رقم {n} إلى مسودة جديدة؟ تستمر النسخة المعروضة حتى تنشر.',
  'history.restored_toast': 'استُعيدت النسخة رقم {n} كمسودة جديدة.',
  'history.next_submit': 'استُعيدت كمسودة. أرسلها للمراجعة لإصدارها.',
  'history.next_publish_draft': 'استُعيدت كمسودة. انشر المسودة لإصدارها.',
  'history.next_publish': 'استُعيدت كمسودة. انشر لإصدارها.',
  'history.note_approval_on': 'تتطلب مساحة العمل هذه الموافقة. يجب مراجعة المسودات المستعادة قبل ظهورها.',
  'history.note_approval_off': 'الاستعادة لا تغيّر المعروض أبدًا، والنشر وحده يغيّره.',
  'history.bytes_gone': 'لم يعد ملف هذه النسخة محفوظًا، فلا يمكن معاينتها أو استعادتها.',
  'history.remote_url_note': 'محتوى خارجي: المحفوظ هو الرابط، أما الصفحة نفسها فبيانات حية لا تُحفظ نسخها.',
  'history.has_schedule': 'مُجدول',

  // ---- move ----
  'move.button': 'نقل إلى مساحة عمل أخرى',
  'move.title': 'نقل إلى مساحة عمل أخرى',
  'move.title_n_one': 'نقل هذه الشاشة إلى مساحة عمل أخرى',
  'move.title_n_other': 'نقل {n} شاشة إلى مساحة عمل أخرى',
  'move.title_n_two': 'نقل شاشتين إلى مساحة عمل أخرى',
  'move.title_n_few': 'نقل {n} شاشات إلى مساحة عمل أخرى',
  'move.to_label': 'النقل إلى',
  'move.choose': 'اختر مساحة عمل…',
  'move.pick_first': 'اختر وجهة الشاشات لترى ما سيتغير.',
  'move.confirm_one': 'نقل الشاشة',
  'move.confirm_other': 'نقل {n} شاشة',
  'move.confirm_two': 'نقل الشاشتين',
  'move.confirm_few': 'نقل {n} شاشات',
  'move.need_admin': 'لا ينقل شاشات مساحة العمل هذه إلى مساحة أخرى إلا مسؤول فيها.',
  'move.no_targets': 'لا توجد مساحة عمل أخرى في هذه المؤسسة أنت مسؤول فيها.',
  'move.stays_behind': 'يبقى ما يلي في مساحة العمل التي تغادرها الشاشات:',
  'move.dropped.groups_one': 'عضوية في مجموعة واحدة',
  'move.dropped.groups_other': 'العضوية في {n} مجموعة',
  'move.dropped.groups_two': 'العضوية في مجموعتين',
  'move.dropped.groups_few': 'العضوية في {n} مجموعات',
  'move.dropped.wall_one': 'مكانها في جدار فيديو واحد',
  'move.dropped.wall_other': 'أماكنها في {n} جدار فيديو',
  'move.dropped.wall_two': 'أماكنها في جداري فيديو',
  'move.dropped.wall_few': 'أماكنها في {n} جدران فيديو',
  'move.dropped.playlist_one': 'قائمة التشغيل الخاصة بشاشة واحدة (وتعرض بدلًا منها قائمة مساحة العمل الجديدة)',
  'move.dropped.playlist_other': 'قوائم التشغيل الخاصة بـ {n} شاشة (وتعرض بدلًا منها قوائم مساحة العمل الجديدة)',
  'move.dropped.playlist_two': 'قائمتا التشغيل الخاصتان بشاشتين (وتعرضان بدلًا منهما قوائم مساحة العمل الجديدة)',
  'move.dropped.playlist_few': 'قوائم التشغيل الخاصة بـ {n} شاشات (وتعرض بدلًا منها قوائم مساحة العمل الجديدة)',
  'move.dropped.layout_one': 'تخطيط واحد',
  'move.dropped.layout_other': '{n} تخطيط',
  'move.dropped.layout_two': 'تخطيطان',
  'move.dropped.layout_few': '{n} تخطيطات',
  'move.dropped.layout_many': '{n} تخطيطًا',
  'move.dropped.default_content_one': 'صورة احتياطية واحدة',
  'move.dropped.default_content_other': '{n} صورة احتياطية',
  'move.dropped.default_content_two': 'صورتان احتياطيتان',
  'move.dropped.default_content_few': '{n} صور احتياطية',
  'move.dropped.schedules_one': 'موعد واحد',
  'move.dropped.schedules_other': '{n} موعد',
  'move.dropped.schedules_two': 'موعدان',
  'move.dropped.schedules_few': '{n} مواعيد',
  'move.dropped.schedules_many': '{n} موعدًا',
  'move.dropped.power_schedules_one': 'جدول طاقة واحد',
  'move.dropped.power_schedules_other': '{n} جدول طاقة',
  'move.dropped.power_schedules_two': 'جدولا طاقة',
  'move.dropped.power_schedules_few': '{n} جداول طاقة',
  'move.dropped.endpoints_one': 'زر طلب ويب واحد',
  'move.dropped.endpoints_other': '{n} زر طلب ويب',
  'move.dropped.endpoints_two': 'زرا طلب ويب',
  'move.dropped.endpoints_few': '{n} أزرار طلب ويب',
  'move.dropped.trigger_assignments_one': 'تعيين مشغّل شرطي واحد',
  'move.dropped.trigger_assignments_other': '{n} تعيين لمشغّلات شرطية',
  'move.dropped.trigger_assignments_two': 'تعيينان لمشغّلات شرطية',
  'move.dropped.trigger_assignments_few': '{n} تعيينات لمشغّلات شرطية',
  'move.dropped.slot_content_one': 'محتوى مكان واحد أُعدّ لهذه الشاشة',
  'move.dropped.slot_content_other': 'محتوى {n} مكان أُعدّ لهذه الشاشات',
  'move.dropped.slot_content_two': 'محتوى مكانين أُعدّ لهذه الشاشات',
  'move.dropped.slot_content_few': 'محتوى {n} أماكن أُعدّ لهذه الشاشات',
  'move.head_office_after': 'في مساحة العمل الجديدة يتحكم المقر الرئيسي بهذه الشاشات، وستعرض "{name}".',
  'move.head_office_leaves': 'يتوقف عرض "{name}" من المقر الرئيسي على هذه الشاشات، وتعرض محتوى مساحة العمل الجديدة.',
  'move.done_one': 'نُقلت شاشة واحدة إلى {workspace}',
  'move.done_other': 'نُقلت {n} شاشة إلى {workspace}',
  'move.done_two': 'نُقلت شاشتان إلى {workspace}',
  'move.done_few': 'نُقلت {n} شاشات إلى {workspace}',
  'move.triggers_showing_again_one': 'عاد مشغّل شرطي واحد للمتجر إلى الظهور على هذه الشاشات.',
  'move.triggers_showing_again_other': 'عادت مشغّلات الفروع ({n}) إلى الظهور على هذه الشاشات.',
  'move.search': 'البحث في مساحات العمل…',
  'move.bring': 'نقل قائمة تشغيلها معها',
  'move.bring_help': 'ينسخ قائمة التشغيل التي تعرضها هذه الشاشة (وما تستخدمه) إلى مساحة العمل الجديدة، فتواصل عرض الشيء نفسه. يبقى الأصل مكانه.',
  'move.bring_none': 'ليست لهذه الشاشة قائمة تشغيل خاصة لنقلها: تعرض ما تحدده مجموعتها أو جدارها أو جدولها.',
  'move.bring_summary': 'يُنسخ إلى مساحة العمل الجديدة:',
  'move.bring.playlist': '"{name}"',
  'move.bring.others_one': 'تُنسخ لأن شاشة أو موعدًا آخر ما زال يستخدم الأصل',
  'move.bring.others_other': 'تُنسخ لأن شاشات أو مجموعات أو مواعيد أخرى ({n}) ما زالت تستخدم الأصل',
  'move.bring.playlists_one': 'قائمة تشغيل واحدة',
  'move.bring.playlists_other': '{n} قائمة تشغيل (مع القوائم المضمّنة فيها)',
  'move.bring.playlists_two': 'قائمتا تشغيل (مع القوائم المضمّنة فيهما)',
  'move.bring.playlists_few': '{n} قوائم تشغيل (مع القوائم المضمّنة فيها)',
  'move.bring.content_one': 'ملف وسائط واحد ({size})',
  'move.bring.content_other': '{n} ملف وسائط ({size})',
  'move.bring.content_two': 'ملفا وسائط ({size})',
  'move.bring.content_few': '{n} ملفات وسائط ({size})',
  'move.bring.widgets_one': 'أداة واحدة',
  'move.bring.widgets_other': '{n} أداة',
  'move.bring.widgets_two': 'أداتان',
  'move.bring.widgets_few': '{n} أدوات',
  'move.bring.kiosk_pages_one': 'صفحة كشك واحدة',
  'move.bring.kiosk_pages_other': '{n} صفحة كشك',
  'move.bring.kiosk_pages_two': 'صفحتا كشك',
  'move.bring.kiosk_pages_few': '{n} صفحات كشك',
  'move.bring.data_sources_one': 'مصدر بيانات واحد',
  'move.bring.data_sources_other': '{n} مصدر بيانات',
  'move.bring.data_sources_two': 'مصدرا بيانات',
  'move.bring.data_sources_few': '{n} مصادر بيانات',
  'move.bring.shaders_one': 'تأثير واحد (shader)',
  'move.bring.shaders_other': '{n} تأثير (shader)',
  'move.bring.shaders_two': 'تأثيران (shader)',
  'move.bring.shaders_few': '{n} تأثيرات (shader)',
  'move.bring.shaders_many': '{n} تأثيرًا (shader)',
  'move.bring.fonts_one': 'خط واحد',
  'move.bring.fonts_other': '{n} خط',
  'move.bring.fonts_two': 'خطان',
  'move.bring.fonts_few': '{n} خطوط',
  'move.bring.fonts_many': '{n} خطًا',
  'move.bring.layout': 'تخطيطها',
  'move.bring.default_content': 'صورتها الاحتياطية',
  'move.bring.reused_one': 'يوجد هناك مصدر بيانات أو تأثير أو خط واحد بالاسم نفسه، فيُستخدم الموجود في مساحة العمل الجديدة',
  'move.bring.reused_other': 'توجد هناك مصادر بيانات أو تأثيرات أو خطوط بالأسماء نفسها ({n})، فيُستخدم الموجود في مساحة العمل الجديدة',
  'move.bring.smart': 'تصل القائمة الذكية كقائمة عادية فيها ما تعرضه الآن (لأن قواعدها كانت ستختار من مكتبة مساحة العمل الجديدة).',
  'move.bring.mandated': 'يتحكم المقر الرئيسي بهذه الشاشات في مساحة العمل الجديدة، فتعرض قائمته، وتُحفظ النسخة لحين انتهاء ذلك.',
  'move.other_org': 'ينقل هذا الشاشات إلى مؤسسة أخرى ({org})، وتنتقل إلى مالكها. تُمسح كلمات المرور والمفاتيح المنسوخة، وتُزال إعدادات المقر الرئيسي للمؤسسة القديمة عنها.',
  'move.other_org_ack': 'أفهم أن هذه الشاشات ستغادر هذه المؤسسة',
  'move.other_org_need_ack': 'حدد "أفهم أن هذه الشاشات ستغادر هذه المؤسسة" أولًا.',
  'move.plan_warning': 'خطة {plan}: عدد الشاشات بعد هذا النقل {after}، والحد المسموح به {limit}. يمكنك نقلها رغم ذلك بصفتك مسؤول المنصة.',

  // ---- config_copy ----
  'config_copy.button': 'نسخ الإعدادات أو تبديلها',
  'config_copy.title': 'نسخ الإعدادات أو تبديلها',
  'config_copy.intro': 'استخدم هذا إذا رُكّبت الشاشات في الأماكن الخطأ: أعطِ "{name}" إعدادات شاشة أخرى، أو بدّل بينهما. لا تتغير الأجهزة نفسها أبدًا (العتاد والإقران وكلمات المرور والمفاتيح).',
  'config_copy.no_others': 'لا توجد شاشة أخرى في مساحة العمل هذه للنسخ منها أو التبديل معها.',
  'config_copy.other_label': 'الشاشة الأخرى',
  'config_copy.search': 'البحث بالاسم أو المكان أو الوسم',
  'config_copy.no_match': 'لا توجد شاشة مطابقة.',
  'config_copy.identify_sent': 'تعرض الشاشة اسمها لبضع ثوانٍ.',
  'config_copy.identify_failed': 'لم تستجب تلك الشاشة. هل هي متصلة؟',
  'config_copy.mode_label': 'ما المطلوب',
  'config_copy.mode.swap': 'تبديل: تأخذ كل شاشة إعدادات الأخرى',
  'config_copy.mode.copy_to': 'نسخ إعدادات هذه الشاشة إلى الأخرى',
  'config_copy.mode.copy_from': 'نسخ إعدادات الشاشة الأخرى إلى هذه',
  'config_copy.pick_first': 'اختر الشاشة الأخرى لترى ما سيتغير.',
  'config_copy.what.swap': 'تتبادل "{a}" و"{b}" الأجزاء المحددة أدناه.',
  'config_copy.what.copy': 'تأخذ "{to}" الأجزاء المحددة أدناه من "{from}". لا تتغير "{from}".',
  'config_copy.changes': 'المختلف: {n}',
  'config_copy.no_changes': 'متطابقة بالفعل',
  'config_copy.same_hidden': 'المتطابق أيضًا: {n}',
  'config_copy.col.field': 'الإعداد',
  'config_copy.col.now_on': 'الحالي على {name}',
  'config_copy.col.replaced_on': 'الحالي على {name} (سيُستبدل)',
  'config_copy.confirm.swap': 'تبديل الإعدادات',
  'config_copy.confirm.copy': 'نسخ الإعدادات',
  'config_copy.done.swap': 'تم تبديل الإعدادات، ويجري تحديث الشاشتين.',
  'config_copy.done.copy': 'تم نسخ الإعدادات، ويجري تحديث الشاشة.',
  'config_copy.class.label': 'الاسم والملاحظات والوسوم والموقع',
  'config_copy.class.content': 'ما تعرضه (قائمة التشغيل والتخطيط والمحتوى الافتراضي)',
  'config_copy.class.display': 'العرض (الاتجاه والخلفية والمنطقة الزمنية ومسافة القراءة)',
  'config_copy.class.behaviour': 'السلوك (وقت إعادة التشغيل والفيديو المباشر ومشاركة الشاشة واللغات ونقاط الاتصال)',
  'config_copy.class.schedules': 'الجداول وجداول الطاقة',
  'config_copy.class.triggers': 'المشغّلات الشرطية التي تستهدف الشاشة',
  'config_copy.class.wall': 'الموضع في جدار الفيديو',
  'config_copy.field.default_content_id': 'المحتوى الافتراضي',
  'config_copy.field.native_video': 'فيديو 4K أصلي',
  'config_copy.field.a11y_viewing_distance_m': 'مسافة المشاهدة (م)',
  'config_copy.field.a11y_screen_diagonal_in': 'قطر الشاشة (بوصة)',
  'config_copy.field.reboot_schedule': 'وقت إعادة التشغيل اليومي',
  'config_copy.field.live_video_enabled': 'الفيديو المباشر',

  // ---- trust ----
  'trust.feature.live_video': 'الفيديو المباشر',

  // ---- live_video ----
  'live_video.title': 'الفيديو المباشر',

  // ---- config_copy ----
  'config_copy.field.remote_enabled': 'التحكم عن بُعد',
  'config_copy.field.screen_share_guest': 'مشاركة الشاشة للضيوف',
  'config_copy.field.screen_share_multi': 'مشاركة عدة أشخاص في الوقت نفسه',
  'config_copy.field.rows.content': 'قوائم خاصة بالمناطق',
  'config_copy.field.rows.schedules': 'الجداول',

  // ---- imp ----
  'imp.cat.schedules': 'الجداول',

  // ---- config_copy ----
  'config_copy.field.rows.behaviour': 'اللغات ونقاط الاتصال',
  'config_copy.field.rows.wall': 'الموضع في الجدار',
  'config_copy.row.wall_seat': '{name}، الصف {row}، العمود {col}',
  'config_copy.row.power': 'الطاقة: {name}',
  'config_copy.row.languages': 'اللغات ({name})',
  'config_copy.row.endpoint': 'نقطة الاتصال: {name}',
  'config_copy.row.schedule': 'الموعد: {name}',
  'config_copy.row.schedule_untitled': 'موعد (بلا عنوان)',
  'config_copy.note.copy_shares': 'النسخ يجعل الشاشتين تتشاركان قائمة التشغيل والتخطيط والمحتوى الافتراضي نفسها دون تكرارها. تعديل القائمة لاحقًا يغيّر الشاشتين.',
  'config_copy.note.copy_no_endpoints': 'تحتوي نقاط الاتصال على بيانات دخول، لذا لا تُنسخ. التبديل ينقلها.',
  'config_copy.note.copy_no_wall': 'يتسع الموضع في جدار الفيديو لشاشة واحدة، فيمكن تبديله لا نسخه.',
  'config_copy.admin_only': 'لمسؤولي مساحة العمل فقط: لم يتغير',
  'config_copy.note.admin_only': 'إعدادات مشاركة الشاشة وإمكانية الوصول لمسؤولي مساحة العمل، فتبقى كما هي.',
  'config_copy.note.hq_power_kept': 'جدول الطاقة الذي يحدده المقر الرئيسي يبقى مع شاشته، لذا تبقى جداول الطاقة كما هي على الشاشتين.',
  'config_copy.note.groups_follow_rules': 'تتبع المجموعات ذات القواعد وسوم الشاشات، فتصبح الشاشات في هذه المجموعات:',
  'config_copy.note.head_office': 'يحدد المقر الرئيسي ما تعرضه {names}. تُنسخ إعداداتها الخاصة رغم ذلك، لكن يستمر عرض قائمة المقر الرئيسي وتبقى قواعده للشاشة معها.',

  // ---- cloud_folders ----
  'cloud_folders.provider_local': 'مجلد على الخادم',
  'cloud_folders.local_folder': 'المجلد على الخادم',
  'cloud_folders.local_hint': 'مجلد على قرص هذا الخادم، وغالبًا مشاركة ملفات موصولة. تُنسخ صوره وفيديوهاته وملفاته الصوتية إلى المكتبة دون تغيير شيء في المصدر. الملف الذي تغيّر خلال آخر {n} ثانية ينتظر المزامنة التالية، تحسبًا لأن نسخه لم يكتمل.',
  'cloud_folders.local_choose': 'اختر مجلدًا أدناه.',
  'cloud_folders.local_selected': 'المحدد: {path}',
  'cloud_folders.local_up': 'لأعلى',

  // ---- storage ----
  'storage.up': 'لأعلى',

  // ---- cloud_folders ----
  'cloud_folders.local_none': 'لا توجد مجلدات فرعية.',
  'cloud_folders.local_counts': 'ملفات الوسائط هنا {media}، والملفات الأخرى {other}.',
  'cloud_folders.local_truncated': 'يظهر أول 500 مجلد فرعي فقط.',
  'cloud_folders.local_unavailable': 'غير متاح: {error}',
  'cloud_folders.settling': 'ما زال يُنسخ: {n} (المزامنة التالية)',
  'cloud_folders.per_subfolder': 'قائمة تشغيل لكل مجلد فرعي: يصبح لكل مجلد في الداخل قائمة باسمه، فإنشاء مجلد يضيف مجموعة لافتات (حتى 50). تذهب الملفات الموجودة في المجلد مباشرة إلى قائمته هو. وإذا اختفى مجلد تتجمد قائمته على آخر ما عرضته.',
  'cloud_folders.per_subfolder_on': 'قائمة تشغيل لكل مجلد فرعي',
  'cloud_folders.subfolder_playlists': 'قوائم المجلدات الفرعية',
  'cloud_folders.subfolder_frozen': '(مجمّدة: تبقى على آخر ما عرضته ولا تتحدّث)',
  'cloud_folders.created_playlists': 'قوائم جديدة للمجلدات الفرعية: {n}',
  'cloud_folders.frozen_playlists': 'قوائم مجلدات فرعية تجمّدت (اختفى المجلد): {n}',
  'cloud_folders.waiting_review': 'ملفات محذوفة باقية حتى الموافقة على تغيير القائمة: {n}',
  'cloud_folders.provider_immich': 'ألبوم Immich',
  'cloud_folders.immich_intro': 'تتزامن صور ألبوم Immich وفيديوهاته بالطريقة نفسها.',
  'cloud_folders.immich_url': 'عنوان خادم Immich',
  'cloud_folders.immich_key': 'مفتاح API لـ Immich',
  'cloud_folders.immich_hint': 'أنشئ مفتاحًا في Immich من Account Settings ثم API Keys بصلاحيات album.read وasset.read وasset.download (وasset.view لتتزامن صور HEIC بصيغة JPEG). يُحفظ مشفّرًا مع مزامنة هذا الألبوم ولا يظهر مرة أخرى.',
  'cloud_folders.immich_hint_self_hosted': 'يجب أن يسمح مسؤول الخادم بخادم Immich الموجود على شبكتك الخاصة (OUTBOUND_ALLOW_HOSTS).',
  'cloud_folders.immich_hint_hosted': 'يجب أن يكون الوصول إلى خادم Immich ممكنًا من الإنترنت.',
  'cloud_folders.immich_link': 'أو الصق رابط الألبوم',
  'cloud_folders.immich_link_hint': 'افتح الألبوم في Immich وانسخ شريط العنوان. استخدم هذا إذا لم يكن الألبوم في القائمة، ويبقى مفتاح API أعلاه مطلوبًا.',
  'cloud_folders.removals_paused': 'الحذف متوقف مؤقتًا (القائمة غير مكتملة، انظر التفاصيل)',
  'cloud_folders.immich_load': 'تحميل الألبومات',
  'cloud_folders.immich_album': 'الألبوم',
  'cloud_folders.immich_album_option': '{name} (العناصر {n})',
  'cloud_folders.immich_no_albums': 'لا يعرض Immich أي ألبومات لمفتاح API هذا.',
  'cloud_folders.immich_choose': 'حمّل الألبومات واختر واحدًا، أو الصق رابط الألبوم.',
  'cloud_folders.immich_change_key': 'تغيير مفتاح API',
  'cloud_folders.immich_key_placeholder': 'مفتاح API جديد لـ Immich',
  'cloud_folders.immich_save_key': 'حفظ المفتاح',
  'cloud_folders.immich_need_key': 'أدخل مفتاح API الجديد.',
  'cloud_folders.immich_key_saved': 'تم حفظ مفتاح API',
  'cloud_folders.immich_no_key': 'لا يوجد مفتاح API محفوظ لهذا الألبوم. أدخل واحدًا من "تغيير مفتاح API".',
  'cloud_folders.waiting_first': 'بانتظار أول مزامنة…',
  'cloud_folders.last_failed': 'فشلت آخر مزامنة: {error}',
  'cloud_folders.unknown_error': 'خطأ غير معروف',

  // ---- servers ----
  'servers.unknown_error': 'خطأ غير معروف',

  // ---- cloud_folders ----
  'cloud_folders.synced': 'تمت المزامنة {when}',
  'cloud_folders.n_added': 'أُضيف {n}',
  'cloud_folders.n_updated': 'تحدّث {n}',
  'cloud_folders.n_removed': 'أُزيل {n}',
  'cloud_folders.n_not_media': 'ليس وسائط {n} (تم تخطيه)',
  'cloud_folders.n_too_large': 'حجمه كبير جدًا {n}',
  'cloud_folders.subfolders_skipped_one': 'مجلد فرعي واحد لم يُزامَن (فعّل "تضمين المجلدات الفرعية")',
  'cloud_folders.subfolders_skipped_other': '{n} مجلد فرعي لم تُزامَن (فعّل "تضمين المجلدات الفرعية")',
  'cloud_folders.subfolders_skipped_two': 'مجلدان فرعيان لم يُزامَنا (فعّل "تضمين المجلدات الفرعية")',
  'cloud_folders.subfolders_skipped_few': '{n} مجلدات فرعية لم تُزامَن (فعّل "تضمين المجلدات الفرعية")',
  'cloud_folders.subfolders_skipped_many': '{n} مجلدًا فرعيًا لم تُزامَن (فعّل "تضمين المجلدات الفرعية")',
  'cloud_folders.n_failed': 'فشل {n}',

  // ---- storage ----
  'storage.mig.failed': 'فشل {n}',

  // ---- platform ----
  'platform.host.tv_failed': 'فشل {n}',

  // ---- trust ----
  'trust.out.errors': 'فشل {n}',

  // ---- cloud_folders ----
  'cloud_folders.playlist_review': 'قائمة التشغيل بانتظار المراجعة',
  'cloud_folders.synced_changes': 'تمت المزامنة {when}: {changes}',
  'cloud_folders.synced_no_changes': 'تمت المزامنة {when}: لا تغييرات',
  'cloud_folders.title': 'المجلدات السحابية',
  'cloud_folders.intro_1': 'تُضاف الصور والفيديوهات والملفات الصوتية في مجلد SharePoint أو OneDrive أو Google Drive إلى المكتبة وتبقى محدّثة: تُستبدل الملفات المتغيرة وتُزال المحذوفة. لا تُزامَن ملفات Office وGoogle Docs وSheets وSlides، ويمكنك عرضها بأداة',
  'cloud_folders.intro_2': '.',
  'cloud_folders.none_set_up': 'لم يُضبط Microsoft 365 ولا Google Drive لمؤسستك بعد.',
  'cloud_folders.add_in': 'أضف واحدًا من',
  'cloud_folders.settings_m365': 'الإعدادات ← Microsoft 365',
  'cloud_folders.settings_gdrive': 'الإعدادات ← Google Drive',
  'cloud_folders.ask_admin': 'اطلب من مسؤول المؤسسة إضافة واحد من الإعدادات.',
  'cloud_folders.paused': '(متوقفة مؤقتًا)',
  'cloud_folders.details': 'التفاصيل',

  // ---- signs ----
  'signs.field.details': 'التفاصيل',
  'signs.tpl.reception.f.rows': 'التفاصيل',

  // ---- cloud_folders ----
  'cloud_folders.every_min': 'كل {n} د',

  // ---- repeat ----
  'repeat.every_min': 'كل {n} د',

  // ---- cloud_folders ----
  'cloud_folders.with_subfolders': 'مع المجلدات الفرعية',
  'cloud_folders.keeps_playlist': 'لها قائمة تشغيل',
  'cloud_folders.files_one': 'ملف واحد',
  'cloud_folders.files_other': '{n} ملف',
  'cloud_folders.files_two': 'ملفان',
  'cloud_folders.files_few': '{n} ملفات',
  'cloud_folders.files_many': '{n} ملفًا',
  'cloud_folders.sync_now': 'المزامنة الآن',

  // ---- canva ----
  'canva.sync_now': 'المزامنة الآن',

  // ---- cloud_folders ----
  'cloud_folders.top_only': 'المجلد الرئيسي فقط',
  'cloud_folders.include_subfolders': 'تضمين المجلدات الفرعية',
  'cloud_folders.stop': 'إيقاف المزامنة',
  'cloud_folders.empty': 'لا توجد مجلدات بعد.',
  'cloud_folders.admin_only': 'لا يضيف مجلدًا إلا مالك المؤسسة أو مسؤولها. يمكنك مزامنة المجلدات هنا الآن أو إيقاف مزامنتها.',
  'cloud_folders.add_a_folder': 'إضافة مجلد',
  'cloud_folders.folder_link': 'رابط المجلد',
  'cloud_folders.name_placeholder': 'اسم المجلد نفسه',
  'cloud_folders.sync_every': 'المزامنة كل (بالدقائق)',
  'cloud_folders.seconds_per_image': 'الثواني لكل صورة',
  'cloud_folders.include_subfolders_opt': 'تضمين المجلدات الفرعية (حتى 5 مستويات)',
  'cloud_folders.keep_playlist_opt': 'إنشاء قائمة تشغيل للمجلد، مرتبة حسب المجلد ثم اسم الملف',
  'cloud_folders.add_folder': 'إضافة المجلد',
  'cloud_folders.hint_google': 'افتح المجلد في Google Drive وانسخ رابطه. شارك المجلد أولًا مع {account} (تكفي صلاحية المشاهدة).',
  'cloud_folders.the_service_account': 'حساب الخدمة',
  'cloud_folders.hint_m365': 'في SharePoint أو OneDrive حدد المجلد، ثم "مشاركة"، ثم "نسخ الرابط". يجب أن يكون للتطبيق وصول إلى ذلك الموقع.',
  'cloud_folders.syncing': 'جارٍ المزامنة…',

  // ---- canva ----
  'canva.syncing': 'جارٍ المزامنة…',

  // ---- cloud_folders ----
  'cloud_folders.confirm_stop': 'هل تريد إيقاف مزامنة هذا المجلد؟ تبقى الملفات الموجودة في المكتبة وقائمة تشغيلها.',
  'cloud_folders.need_link': 'الصق رابط مشاركة المجلد',
  'cloud_folders.checking': 'جارٍ فحص المجلد…',
  'cloud_folders.added': 'تمت إضافة المجلد، وبدأت أول مزامنة.',

  // ---- gdrive ----
  'gdrive.intro': 'اربط حساب خدمة Google Cloud الخاص بمؤسستك لمزامنة مجلدات Google Drive مع مكتبة المحتوى.',
  'gdrive.intro_steps_1': 'في Google Cloud: أنشئ حساب خدمة، وفعّل',
  'gdrive.intro_steps_2': 'في مشروعه، ثم أنشئ مفتاح JSON.',
  'gdrive.intro_share': 'ثم شارك كل مجلد Drive مع عنوان حساب الخدمة (تكفي صلاحية المشاهدة).',
  'gdrive.share_with': 'شارك المجلدات مع:',
  'gdrive.json_key': 'مفتاح JSON لحساب الخدمة',

  // ---- rooms ----
  'rooms.f_sa_json': 'مفتاح JSON لحساب الخدمة',

  // ---- gdrive ----
  'gdrive.key_set': 'يوجد مفتاح محفوظ. اتركه فارغًا للإبقاء عليه.',
  'gdrive.key_paste': 'الصق ملف مفتاح JSON كاملًا',
  'gdrive.saved': 'تم حفظ إعداد Google Drive',
  'gdrive.test_ok': 'قبلت Google حساب الخدمة',
  'gdrive.confirm_remove': 'هل تريد إزالة حساب خدمة Google؟ تتوقف مزامنة مجلدات Drive حتى يُضبط من جديد. تبقى الملفات المتزامنة في المكتبة.',
  'gdrive.removed': 'تمت إزالة Google Drive',

  // ---- m365 ----
  'm365.intro': 'اربط تطبيق Microsoft Entra الخاص بمؤسستك لمزامنة مجلدات SharePoint وOneDrive مع مكتبة المحتوى.',
  'm365.intro_perm_1': 'سجّل تطبيقًا في مؤسستك (tenant)، وامنحه إذن التطبيق',
  'm365.intro_perm_2': 'بموافقة المسؤول، ثم أنشئ سرًا للعميل (client secret).',
  'm365.tenant_id': 'معرّف الدليل (Directory/tenant ID)',

  // ---- bi ----
  'bi.f_tenant_id': 'معرّف الدليل (Directory/tenant ID)',

  // ---- m365 ----
  'm365.client_id': 'معرّف التطبيق (Application/client ID)',

  // ---- rooms ----
  'rooms.f_client_id': 'معرّف التطبيق (Application/client ID)',

  // ---- bi ----
  'bi.f_client_id': 'معرّف التطبيق (Application/client ID)',

  // ---- m365 ----
  'm365.client_secret': 'قيمة سر العميل (Client secret)',
  'm365.secret_set': 'يوجد سر محفوظ. اتركه فارغًا للإبقاء عليه.',
  'm365.secret_paste': 'الصق قيمة السر (VALUE)، لا معرّفه',
  'm365.saved': 'تم حفظ إعداد Microsoft 365',
  'm365.test_ok': 'قبلت Microsoft بيانات التطبيق',
  'm365.confirm_remove': 'هل تريد إزالة تطبيق Microsoft 365؟ تتوقف مزامنة المجلدات حتى يُضبط من جديد. تبقى الملفات المتزامنة في المكتبة.',
  'm365.removed': 'تمت إزالة Microsoft 365',

  // ---- storage ----
  'storage.provider_local': 'القرص المحلي',
  'storage.scope_instance': 'الخادم',
  'storage.scope_organization': 'المؤسسة',

  // ---- platform ----
  'platform.att.col_org': 'المؤسسة',
  'platform.traffic.col_org': 'المؤسسة',

  // ---- trust ----
  'trust.exp.kind_org': 'المؤسسة',

  // ---- imp ----
  'imp.cat.organization': 'المؤسسة',

  // ---- storage ----
  'storage.title': 'مكان تخزين الوسائط',
  'storage.intro_1': 'تخزّن مساحة العمل الملفات الجديدة في المكان الذي اختارته، وإلا ففي مكان المؤسسة، وإلا ففي المكان الافتراضي لهذا الخادم. تغيير الاختيار يؤثر في الملفات الجديدة فقط. استخدم',
  'storage.intro_move': 'نقل الوسائط إلى هنا',
  'storage.intro_2': 'لنقل الملفات الموجودة. تواصل الشاشات العرض أثناء ذلك من أي نسخة متاحة.',
  'storage.org_uploads_go_to': 'المؤسسة: تُحفظ الملفات الجديدة في',
  'storage.instance_default_opt': 'افتراضي الخادم ({name})',
  'storage.locked_copying': 'مقفل أثناء النسخ.',
  'storage.ws_choice': 'السماح لمسؤولي مساحات العمل باختيار مكان التخزين لمساحاتهم',
  'storage.ws_choice_hint': 'متوقف افتراضيًا: مكان وسائط مساحة العمل قرار المؤسسة. يمكن لمسؤولي المؤسسة تحديده أدناه دائمًا.',
  'storage.ws_uploads_go_to_named': 'مساحة العمل هذه ({name}): تُحفظ الملفات الجديدة في',
  'storage.ws_uploads_go_to': 'مساحة العمل هذه: تُحفظ الملفات الجديدة في',
  'storage.follow_org_opt': 'حسب المؤسسة ({name})',
  'storage.ws_override_unusable': 'لا يستطيع المكان المختار استقبال الملفات الآن (محذوف، أو للقراءة فقط، أو يجب إدخال مفتاحه من جديد)، لذا تُحفظ الملفات الجديدة في {name}.',
  'storage.ws_own_storage': 'لمساحة العمل هذه تخزين خاص بها، لذا لا تشملها عمليات النقل على مستوى المؤسسة.',
  'storage.direct_label': 'السماح لشاشات مساحة العمل هذه بالتنزيل من الحاوية مباشرة',
  'storage.direct_default': 'الافتراضي (نعم، إذا كان للحاوية عنوان عام)',
  'storage.yes': 'نعم',

  // ---- os_updates ----
  'os_updates.yes': 'نعم',

  // ---- corp ----
  'corp.yes': 'نعم',

  // ---- trust ----
  'trust.yes': 'نعم',

  // ---- ai_guide ----
  'ai_guide.cap.yes': 'نعم',

  // ---- storage ----
  'storage.direct_no': 'لا، دائمًا عبر هذا الخادم',
  'storage.direct_hint': 'اختر "لا" للشاشات على شبكة لا تستطيع الوصول إلى الحاوية، فيقرأ هذا الخادم الملفات منها ويرسلها إليها.',
  'storage.col_bucket': 'الحاوية',
  'storage.col_mode': 'الوضع',

  // ---- trigger ----
  'trigger.mode': 'الوضع',

  // ---- storage ----
  'storage.col_files': 'الملفات',

  // ---- admin ----
  'admin.plugins.files': 'الملفات',

  // ---- storage ----
  'storage.add_profile': 'إضافة مكان تخزين',
  'storage.saved_new_only': 'تم الحفظ للملفات الجديدة فقط. تبقى الملفات الموجودة مكانها.',
  'storage.scope_opt_org': 'المؤسسة: يمكن لكل مساحات العمل فيها استخدامه',
  'storage.scope_opt_ws_named': 'مساحة العمل هذه فقط ({name})',
  'storage.scope_opt_ws': 'مساحة العمل هذه فقط',
  'storage.key_unreadable_jwt': 'تعذّرت قراءة المفتاح: تغيّر سر JWT لهذا الخادم. عدّله وأدخل المفتاح من جديد.',
  'storage.key_hint': 'المفتاح …{hint}',
  'storage.level_workspace_named': 'مساحة العمل: {name}',
  'storage.server_config': '(إعداد الخادم)',
  'storage.mode_ro': 'للقراءة فقط',
  'storage.mode_rw': 'قراءة وكتابة',
  'storage.test': 'اختبار',

  // ---- stock ----
  'stock.admin.test': 'اختبار',

  // ---- canva ----
  'canva.test': 'اختبار',

  // ---- rooms ----
  'rooms.test': 'اختبار',

  // ---- auto ----
  'auto.test': 'اختبار',

  // ---- social ----
  'social.test': 'اختبار',

  // ---- sso ----
  'sso.test': 'اختبار',

  // ---- ai_settings ----
  'ai_settings.test': 'اختبار',

  // ---- bi ----
  'bi.test': 'اختبار',

  // ---- storage ----
  'storage.browse': 'تصفّح',

  // ---- bi ----
  'bi.w_browse': 'تصفّح',

  // ---- storage ----
  'storage.move_org_here': 'نقل المؤسسة إلى هنا',
  'storage.move_ws_here': 'نقل مساحة العمل هذه إلى هنا',
  'storage.mig.copying': 'جارٍ النسخ',
  'storage.mig.ready': 'تم النسخ ولم يتم التبديل بعد',
  'storage.mig.committed': 'تم التبديل وما زالت النسخ القديمة محفوظة',
  'storage.mig.draining': 'جارٍ إزالة النسخ القديمة',
  'storage.mig.scope_this_ws': 'مساحة العمل هذه',
  'storage.mig.scope_one_ws': 'مساحة عمل واحدة',
  'storage.mig.scope_org': 'المؤسسة',
  'storage.mig.heading': '{label}: {scope} إلى {target}',
  'storage.mig.verified': 'تم التحقق من {verified} من {total} ({pct}%)',
  'storage.mig.last_error': 'آخر خطأ: {error}',
  'storage.mig.copying_hint_1': 'ما زالت الشاشات تُخدم من النسخ الحالية.',
  'storage.mig.switch_word': 'التبديل',
  'storage.mig.copying_hint_2': 'يجعل النسخ الجديدة هي الأساسية، وتبقى القديمة قابلة للقراءة حتى تزيلها.',
  'storage.mig.committed_hint': 'تُفضَّل النسخ الجديدة عند القراءة، وتُستخدم القديمة إذا تعذّرت الجديدة، حتى تزيلها.',
  'storage.mig.switch_btn': 'التبديل إلى النسخ الجديدة',
  'storage.mig.remove_btn': 'إزالة النسخ القديمة',
  'storage.mig.abort_btn': 'التوقف والإبقاء على النسخ الحالية',
  'storage.confirm_delete': 'هل تريد حذف مكان التخزين "{name}"؟ لا تُمس الملفات، ولا يمكن حذف مكان ما زالت فيه ملفات.',
  'storage.deleted': 'تم الحذف',
  'storage.confirm_migrate_ws': 'هل تريد نسخ كل ملفات مساحة العمل هذه إلى "{name}"؟ لا يُبدَّل شيء أو يُزال حتى تختار ذلك، وتواصل الشاشات العرض طوال العملية.',
  'storage.confirm_migrate_org': 'هل تريد نسخ كل ملفات هذه المؤسسة إلى "{name}" (عدا مساحات العمل ذات التخزين الخاص)؟ لا يُبدَّل شيء أو يُزال حتى تختار ذلك، وتواصل الشاشات العرض طوال العملية.',
  'storage.copy_started': 'بدأ النسخ',
  'storage.switched': 'تم التبديل. تبقى النسخ القديمة حتى تزيلها.',
  'storage.confirm_drain': 'هل تريد إزالة النسخ القديمة؟ تُزال فقط النسخ التي كتبها ScreenTinker، وفقط عند وجود نسخة أخرى جاهزة. لا يمكن التراجع عن هذا.',
  'storage.removed_copies_one': 'أُزيلت نسخة قديمة واحدة',
  'storage.removed_copies_other': 'أُزيلت {n} نسخة قديمة',
  'storage.removed_copies_two': 'أُزيلت نسختان قديمتان',
  'storage.removed_copies_few': 'أُزيلت {n} نسخ قديمة',
  'storage.stopped': 'تم الإيقاف، وبقيت كل النسخ الموجودة.',
  'storage.listing': 'جارٍ عرض الملفات…',
  'storage.not_media': 'ليس نوع وسائط',
  'storage.empty': 'فارغ.',
  'storage.import_reference': 'ربط: عرضه من هذه الحاوية دون تعديله أبدًا',
  'storage.import_copy': 'نسخ: حفظه في تخزين مساحة العمل هذه',
  'storage.import_selected': 'استيراد المحدد',
  'storage.select_one': 'حدد ملفًا واحدًا على الأقل',
  'storage.imported_refused': 'المستورد {n}، والمرفوض {refused}: {error}',
  'storage.imported': 'المستورد {n}',
  'storage.instance_intro_one': 'مكان وسائط كل مؤسسة لم تختر تخزينها الخاص (تتبعه حاليًا مؤسسة واحدة). يمكن لكل مؤسسة ومساحة عمل اختيار مكانها من الإعدادات.',
  'storage.instance_intro_other': 'مكان وسائط كل مؤسسة لم تختر تخزينها الخاص (تتبعه حاليًا {n} مؤسسة). يمكن لكل مؤسسة ومساحة عمل اختيار مكانها من الإعدادات.',
  'storage.instance_intro_two': 'مكان وسائط كل مؤسسة لم تختر تخزينها الخاص (تتبعه حاليًا مؤسستان). يمكن لكل مؤسسة ومساحة عمل اختيار مكانها من الإعدادات.',
  'storage.instance_intro_few': 'مكان وسائط كل مؤسسة لم تختر تخزينها الخاص (تتبعه حاليًا {n} مؤسسات). يمكن لكل مؤسسة ومساحة عمل اختيار مكانها من الإعدادات.',
  'storage.env_set_by': 'محدد في متغيرات بيئة الخادم:',
  'storage.env_hint_with_profile': 'المتغير STORAGE_PROVIDER محدد، فهو افتراضي الخادم، والمكان أدناه',
  'storage.env_not_in_effect': 'غير مطبّق',
  'storage.env_hint': 'المتغير STORAGE_PROVIDER محدد، فهو افتراضي الخادم.',
  'storage.env_hint_unset': 'أزل المتغير وأعد تشغيل الخادم لإدارة الافتراضي من هنا.',
  'storage.in_effect': 'مطبّق',
  'storage.key_unreadable': 'تعذّرت قراءة المفتاح: أدخله من جديد.',
  'storage.no_instance_profile': 'لا يوجد مكان تخزين محدد للخادم: تُحفظ الوسائط على القرص المحلي.',
  'storage.add_instance': 'إضافة تخزين للخادم',
  'storage.confirm_delete_instance': 'هل تريد حذف مكان تخزين الخادم "{name}"؟ تعود المؤسسات التي تتبع افتراضي الخادم إلى القرص المحلي للملفات الجديدة. لا يمكن حذف مكان ما زالت فيه ملفات.',
  'storage.form.belongs_to': 'يتبع',
  'storage.form.s3_opt': 'S3 أو متوافق معه (AWS وMinIO وR2 وB2 وWasabi وSpaces…)',
  'storage.form.container': 'الحاوية (Container)',
  'storage.form.endpoint': 'عنوان الخدمة',
  'storage.form.endpoint_s3_hint': '(الفارغ = AWS)',
  'storage.form.endpoint_azure_hint': '(الفارغ = سحابة Azure العامة، أو رابط حساب Azurite أو سحابة سيادية)',
  'storage.form.public_endpoint': 'العنوان العام',
  'storage.form.public_endpoint_hint': '(الاسم الذي تصل إليه الشاشات. الفارغ مع عنوان مخصص = تُخدم الشاشات عبر هذا الخادم)',
  'storage.form.public_base': 'الرابط العام الأساسي',
  'storage.form.public_base_hint': '(شبكة CDN اختيارية أمام حاوية عامة القراءة، دون توقيع)',
  'storage.form.region': 'المنطقة',

  // ---- migrate ----
  'migrate.field.region': 'المنطقة',

  // ---- storage ----
  'storage.form.region_hint': '(الفارغ = us-east-1، ويستخدم R2 القيمة auto)',
  'storage.form.addressing': 'أسلوب العنونة',
  'storage.form.addr_auto': 'تلقائي (بالمسار مع عنوان مخصص)',
  'storage.form.addr_path': 'بالمسار (Path-style)',
  'storage.form.addr_virtual': 'باسم المضيف (Virtual-hosted)',
  'storage.form.prefix': 'البادئة',
  'storage.form.prefix_hint': '(مجلد اختياري داخل الحاوية)',
  'storage.form.mode_rw': 'قراءة وكتابة: يمكن حفظ الملفات هنا (ضمن st/ فقط)',
  'storage.form.mode_ro': 'للقراءة فقط: ربط حاوية موجودة والاستيراد منها',
  'storage.form.priority': 'أولوية القراءة',
  'storage.form.priority_hint': '(الأصغر يُجرَّب أولًا إذا كانت للملف عدة نسخ، والقرص المحلي 0)',
  'storage.form.presign': 'السماح للشاشات بالتنزيل مباشرة بروابط قصيرة الأجل (إذا أمكن الوصول إلى العنوان)',
  'storage.form.private': 'العنوان على هذا الجهاز أو على شبكة خاصة (مثل MinIO بجانب هذا الخادم)',
  'storage.form.unchanged': 'دون تغيير، اتركه فارغًا للإبقاء عليه',
  'storage.form.access_key_id': 'معرّف مفتاح الوصول',
  'storage.form.secret_key': 'مفتاح الوصول السري',
  'storage.form.conn_string': 'سلسلة الاتصال',
  'storage.form.conn_string_hint': '(أو حقول الحساب أدناه)',
  'storage.form.account_name': 'اسم الحساب',
  'storage.form.account_key': 'مفتاح الحساب',
  'storage.form.sas': 'رمز SAS',
  'storage.form.sas_hint': '(مع SAS وحده تُخدم الشاشات دائمًا عبر هذا الخادم)',
  'storage.form.keys_note': 'تُشفَّر المفاتيح بسر JWT لهذا الخادم ولا تظهر مرة أخرى. إذا تغيّر السر فأدخلها هنا من جديد.',

  // ---- stock ----
  'stock.open_title': 'صور مجانية',
  'stock.open_title_media': 'صور وفيديوهات مجانية',
  'stock.open_desc': 'ابحث في آلاف الصور المجانية لاستخدامها على شاشاتك',
  'stock.search_label': 'البحث عن صور مجانية',
  'stock.search_ph': 'ابحث عن صور مجانية، مثل قهوة (coffee)',
  'stock.search_ph_video': 'ابحث عن فيديوهات مجانية، مثل أمواج البحر (ocean waves)',
  'stock.search': 'بحث',

  // ---- canva ----
  'canva.search': 'بحث',

  // ---- social ----
  'social.src_search': 'بحث',

  // ---- stock ----
  'stock.quick_label': 'عمليات بحث مقترحة',
  'stock.quick.coffee': 'قهوة',
  'stock.quick.food': 'طعام',
  'stock.quick.retail': 'تجزئة',
  'stock.quick.office': 'مكتب',
  'stock.quick.nature': 'طبيعة',
  'stock.quick.abstract': 'خلفيات تجريدية',
  'stock.quick.city': 'مدينة',
  'stock.quick.fitness': 'لياقة',
  'stock.quick.restaurant': 'مطعم',
  'stock.quick.health': 'رعاية صحية',
  'stock.quick.holiday': 'أعياد وعطلات',
  'stock.quick.texture': 'خامات',
  'stock.type_label': 'صور أو فيديوهات',
  'stock.type_photo': 'صور',
  'stock.provider_label': 'المزوّد',

  // ---- ai_settings ----
  'ai_settings.provider': 'المزوّد',

  // ---- stock ----
  'stock.searching': 'جارٍ البحث...',
  'stock.search_failed': 'لم ينجح البحث. حاول من جديد.',
  'stock.no_results': 'لا توجد نتائج لـ "{q}". جرّب كلمة أخرى.',
  'stock.more': 'المزيد من النتائج',
  'stock.provided_by': 'مقدَّمة من {provider}',
  'stock.credit_photo': 'صورة من {author} على {provider}',
  'stock.credit_video': 'فيديو من {author} على {provider}',
  'stock.credit_provider': 'من {provider}',
  'stock.add': 'إضافة المحدد',
  'stock.add_n_one': 'إضافة العنصر المحدد',
  'stock.add_n_other': 'إضافة {n} عنصر محدد',
  'stock.add_n_two': 'إضافة العنصرين المحددين',
  'stock.add_n_few': 'إضافة {n} عناصر محددة',
  'stock.add_n_many': 'إضافة {n} عنصرًا محددًا',
  'stock.adding': 'جارٍ إضافة {n} من {total}...',
  'stock.add_failed': 'تعذّرت الإضافة. حاول من جديد.',
  'stock.setup_hint': 'الصور المجانية متوقفة: لا يوجد مفتاح API لـ Pexels أو Pixabay على هذا الخادم.',
  'stock.setup_link': 'أضف مفتاحًا من المنصة > النظام',
  'stock.inspector.credit': 'المصدر',
  'stock.admin.title': 'الصور المجانية',
  'stock.admin.desc': 'يتيح للجميع البحث في Pexels وPixabay عند اختيار المحتوى. تبقى المفاتيح على هذا الخادم، وتمر عمليات البحث والتنزيل من خلاله.',
  'stock.admin.from_env': 'محدد عبر {env} في متغيرات البيئة',
  'stock.admin.saved': 'تم حفظ المفتاح',
  'stock.admin.saved_toast': 'تم حفظ المفتاح',
  'stock.admin.not_set': 'لا يوجد مفتاح',
  'stock.admin.get_key': 'الحصول على مفتاح API مجاني',
  'stock.admin.key_label': 'مفتاح API لـ {provider}',
  'stock.admin.key_ph': 'الصق مفتاح API',
  'stock.admin.key_ph_replace': 'الصق مفتاحًا جديدًا ليحل محل المحفوظ',
  'stock.admin.testing': 'جارٍ الاختبار...',
  'stock.admin.test_ok': 'المفتاح يعمل.',
  'stock.admin.test_failed': 'لم يعمل المفتاح.',
  'stock.admin.note': 'تُحفظ المفاتيح مشفّرة ولا تظهر مرة أخرى. المفتاح المحدد في متغيرات البيئة له الأولوية، ولا يمكن تغييره إلا هناك.',

  // ---- canva ----
  'canva.not_set_up': 'لم يُضبط Canva لهذه المؤسسة.',
  'canva.not_set_up_admin': 'أضف تكامل Canva الخاص بمؤسستك من الإعدادات لاستيراد التصاميم منه.',
  'canva.open_settings': 'فتح الإعدادات',
  'canva.connect_desc': 'استورد تصاميمك من Canva. تتحدّث التصاميم المرتبطة هنا عندما تغيّرها في Canva.',
  'canva.connect': 'ربط Canva',
  'canva.connected_as': 'متصل باسم {name}.',
  'canva.your_account': 'حسابك في Canva',
  'canva.add': 'إضافة من Canva',
  'canva.picker_title': 'إضافة من Canva',
  'canva.disconnect_confirm': 'هل تريد قطع الاتصال بحسابك في Canva؟ يبقى ما استوردته في المكتبة، لكنه لن يتحدّث من Canva.',
  'canva.disconnected': 'تم قطع الاتصال بـ Canva.',
  'canva.connected_toast': 'تم الاتصال بـ Canva.',
  'canva.err_refused': 'لم يُمنح الوصول إلى Canva.',
  'canva.err_expired': 'انتهت صلاحية تسجيل الدخول إلى Canva. جرّب "ربط Canva" من جديد.',
  'canva.err_not_configured': 'لم يعد Canva مضبوطًا لهذه المؤسسة.',
  'canva.err_failed': 'تعذّر الاتصال بـ Canva. حاول من جديد.',
  'canva.err_timeout': 'يستغرق Canva وقتًا أطول من المعتاد. عد بعد دقيقة.',
  'canva.search_placeholder': 'البحث في تصاميمك',
  'canva.no_designs': 'لم يُعثر على تصاميم.',
  'canva.load_more': 'تحميل المزيد',
  'canva.pages_count': 'الصفحات {n}',
  'canva.back': 'التصاميم',
  'canva.format_png': 'صور (واحدة لكل صفحة)',
  'canva.select_all': 'تحديد الكل / لا شيء',
  'canva.make_playlist': 'إنشاء قائمة تشغيل أيضًا بترتيب الصفحات',
  'canva.sync_note': 'تبقى العناصر المستوردة مرتبطة بالتصميم. عندما يتغير في Canva تتحدّث هنا خلال 30 دقيقة، أو فورًا عبر "المزامنة الآن".',
  'canva.import': 'استيراد',

  // ---- imp ----
  'imp.step.import': 'استيراد',
  'imp.choose.go': 'استيراد',

  // ---- migrate ----
  'migrate.run': 'استيراد',

  // ---- canva ----
  'canva.importing': 'جارٍ التصدير من Canva…',
  'canva.choose_pages': 'اختر صفحة واحدة على الأقل.',
  'canva.imported': 'العناصر المستوردة من Canva: {n}.',
  'canva.linked_badge': 'مرتبط بـ Canva',
  'canva.sync_problem': 'فشلت آخر مزامنة',
  'canva.synced': 'تم التحديث من Canva.',
  'canva.up_to_date': 'مطابق لأحدث نسخة في Canva.',
  'canva.sync_failed': 'فشلت مزامنة Canva. مرّر المؤشر فوق الشارة لمعرفة السبب.',
  'canva.settings_title': 'تكامل Canva',
  'canva.settings_blurb': 'اربط تكامل Canva للمطورين الخاص بمؤسستك ليتمكن الأشخاص من استيراد التصاميم. أنشئه في Canva Developer Portal والصق معرّف العميل والسر هنا.',
  'canva.settings_blurb_instance': 'يوجد تكامل Canva على هذا الخادم بالفعل. أضف تكامل مؤسستك هنا لاستخدامه بدلًا منه (مثل تطبيق Canva Enterprise الخاص بكم).',
  'canva.f_client_id': 'معرّف العميل (Client ID)',

  // ---- sso ----
  'sso.f_client_id': 'معرّف العميل (Client ID)',

  // ---- migrate ----
  'migrate.field.client_id': 'معرّف العميل (Client ID)',

  // ---- pos ----
  'pos.client_id': 'معرّف العميل (Client ID)',

  // ---- canva ----
  'canva.f_client_secret': 'سر العميل (Client secret)',

  // ---- rooms ----
  'rooms.f_client_secret': 'سر العميل (Client secret)',

  // ---- bi ----
  'bi.f_client_secret': 'سر العميل (Client secret)',

  // ---- migrate ----
  'migrate.field.client_secret': 'سر العميل (Client secret)',

  // ---- pos ----
  'pos.client_secret': 'سر العميل (Client secret)',

  // ---- canva ----
  'canva.secret_set': 'يوجد سر محفوظ. اتركه فارغًا للإبقاء عليه.',
  'canva.secret_hint': 'يُحفظ مشفّرًا ولا يظهر مرة أخرى.',

  // ---- sso ----
  'sso.f_ldap_bind_password_hint': 'يُحفظ مشفّرًا ولا يظهر مرة أخرى.',

  // ---- canva ----
  'canva.redirect_label': 'رابط إعادة التوجيه، أضفه إلى التكامل في Canva',
  'canva.scopes_label': 'النطاقات (scopes) المطلوب تفعيلها',
  'canva.saved': 'تم حفظ تكامل Canva.',
  'canva.testing': 'جارٍ التحقق مع Canva…',
  'canva.test_caveat': 'يتحقق هذا من معرّف العميل والسر، ولا يمكنه التحقق من رابط إعادة التوجيه أو النطاقات. ربط حساب يتحقق منها.',
  'canva.remove_confirm': 'هل تريد إزالة تكامل Canva؟ تنتهي كل اتصالات Canva به، وتتوقف العناصر المرتبطة عن التحديث.',
  'canva.removed': 'تمت إزالة تكامل Canva.',

  // ---- calendar ----
  'calendar.widget.loading': 'جارٍ تحميل التقاويم…',
  'calendar.widget.calendars_hint': 'كل تقويم هو مصدر بيانات iCalendar في مساحة العمل هذه. يقرؤه الخادم ويحتفظ بآخر نسخة، فتعرضه الشاشة حتى دون اتصال. حدد ما تريد عرضه وأعطِ كلًا منها لونًا.',
  'calendar.widget.none': 'لا توجد تقاويم بعد. أضف واحدًا أدناه أو من صفحة مصادر البيانات (النوع iCalendar).',
  'calendar.widget.missing': '{name} (مصدر البيانات غير موجود)',
  'calendar.widget.countdown_all': 'عد تنازلي لكل حدث',
  'calendar.widget.add_title': 'إضافة تقويم بعنوانه',
  'calendar.widget.add_name_ph': 'الاسم، مثل العائلة',
  'calendar.widget.add_countdown': 'أعياد ميلاد أو عطلات: قراءة سنة قادمة وعد تنازلي لكل حدث',
  'calendar.widget.add': 'إضافة التقويم',
  'calendar.widget.add_missing': 'أدخل اسم التقويم وعنوانه.',
  'calendar.widget.add_hint': 'استخدم عنوان iCal للتقويم (Google: الإعدادات، ثم "العنوان السري بتنسيق iCal"؛ Outlook: نشر التقويم، رابط ICS؛ iCloud: تقويم عام). عامل العنوان السري ككلمة مرور: كل من لديه العنوان يستطيع قراءة التقويم.',
  'calendar.widget.days': 'عدد الأيام المعروضة (من 1 إلى 7)',
  'calendar.widget.keywords': 'عد تنازلي للأحداث التي يحتوي عنوانها على',
  'calendar.widget.keywords_ph': 'عيد ميلاد, عطلة, رحلة',
  'calendar.widget.keywords_hint': 'افصل بين الكلمات بفواصل. لا فرق بين الأحرف الكبيرة والصغيرة. الحدث المتكرر يُعد لموعده القادم فقط.',
  'calendar.widget.countdown_max': 'أقصى عدد للعد التنازلي (من 0 إلى 6)',
  'calendar.widget.countdown_days': 'بدء العد التنازلي قبل هذا العدد من الأيام (من 1 إلى 366)',
  'calendar.widget.hour_cycle': 'صيغة الوقت',
  'calendar.widget.hour_auto': 'حسب المعتاد في اللغة',
  'calendar.widget.hour_12': '12 ساعة (3:00 م)',
  'calendar.widget.hour_24': '24 ساعة (15:00)',
  'calendar.widget.locale': 'لغة التواريخ (اختياري)',
  'calendar.widget.locale_hint': 'رمز لغة مثل ar-EG أو en-GB. الفارغ يستخدم لغة الشاشة نفسها.',
  'calendar.widget.theme': 'المظهر',

  // ---- menu ----
  'menu.theme': 'المظهر',

  // ---- news ----
  'news.field.layout': 'المظهر',

  // ---- calendar ----
  'calendar.widget.show_location': 'إظهار مكان الأحداث',
  'calendar.widget.timezone': 'المنطقة الزمنية',

  // ---- rooms ----
  'rooms.timezone': 'المنطقة الزمنية',

  // ---- migrate ----
  'migrate.field.timezone': 'المنطقة الزمنية',

  // ---- calendar ----
  'calendar.widget.tz_screen': 'المنطقة الزمنية للشاشة',
  'calendar.widget.tz_fixed': 'منطقة زمنية ثابتة',
  'calendar.widget.tz_pick': 'ساعة الشاشة نفسها',
  'calendar.widget.tz_hint': 'تستخدم كل شاشة تعرض هذه الأداة هذه المنطقة لتحديد "اليوم" وأوقات الأحداث.',

  // ---- rooms ----
  'rooms.title': 'غرف الاجتماعات',

  // ---- trust ----
  'trust.int.rooms': 'غرف الاجتماعات',
  'trust.feature.rooms': 'غرف الاجتماعات',

  // ---- rooms ----
  'rooms.blurb': 'اربط تطبيق Microsoft 365 أو حساب خدمة Google الخاص بك لتتمكن شاشات الغرف من قراءة تقاويمها والحجز من الشاشة. الغرف المنشورة بعنوان ICS لا تحتاج إلى ربط.',
  'rooms.none': 'لا توجد تقاويم مربوطة بعد.',
  'rooms.add_connection': 'ربط تقويم',
  'rooms.f_kind': 'نظام التقويم',
  'rooms.kind_m365': 'Microsoft 365 (تطبيق Entra)',
  'rooms.kind_google': 'Google Workspace (حساب خدمة)',
  'rooms.f_tenant': 'معرّف المؤسسة (Tenant ID)',
  'rooms.f_sa_json_hint': 'الصق ملف المفتاح كاملًا. يُحفظ عنوان الحساب والمفتاح الخاص فقط، مشفّرين.',
  'rooms.f_subject': 'المسؤول الذي يُنفَّذ باسمه (اختياري)',
  'rooms.f_subject_hint': 'مطلوب للتفويض على مستوى النطاق ولعرض غرفك. اتركه فارغًا إذا كان تقويم كل غرفة مشارَكًا مع حساب الخدمة.',
  'rooms.f_read_only': 'للقراءة فقط',
  'rooms.f_read_only_hint': 'عرض الغرف دون حجزها أو إخلائها من الشاشة أبدًا.',
  'rooms.secret_keep': 'اتركه فارغًا للإبقاء على السر المحفوظ.',
  'rooms.read_only': 'للقراءة فقط',
  'rooms.acting_as': 'يعمل باسم',
  'rooms.test_ok': 'تم تسجيل الدخول.',
  'rooms.test_rooms': 'الغرف الظاهرة: {n}.',
  'rooms.confirm_delete': 'هل تريد إزالة ربط هذا التقويم؟',
  'rooms.rules': 'ما يُسمح به لشاشات الغرف',
  'rooms.end_any': 'السماح للشاشة بإنهاء أي اجتماع مبكرًا',
  'rooms.end_any_hint': 'عند الإيقاف لا يمكن إنهاء إلا الاجتماعات المحجوزة من الشاشة. عند التفعيل ترفض الغرفة الاجتماع ويُبلَّغ منظّمه، ولا يُلغى الاجتماع نفسه.',
  'rooms.release_min': 'إخلاء الغرفة إذا لم يسجّل أحد حضوره (بالدقائق، 0 = متوقف)',
  'rooms.release_min_hint': 'عند ضبطه تطلب الشاشة تسجيل الحضور، وتُخلى الغرفة إذا لم يسجّل أحد حضوره خلال هذه الدقائق من بداية الاجتماع.',
  'rooms.save_rules': 'حفظ القواعد',

  // ---- smart ----
  'smart.save': 'حفظ القواعد',

  // ---- grouprules ----
  'grouprules.save': 'حفظ القواعد',

  // ---- rooms ----
  'rooms.loading': 'جارٍ تحميل الغرف…',
  'rooms.room': 'الغرفة',
  'rooms.choose_room': 'اختر غرفة…',
  'rooms.ask_admin': 'يمكن لمسؤول مساحة العمل إضافة الغرف.',
  'rooms.details': 'عناوين الاجتماعات ومنظّموها',
  'rooms.details_private_hidden': 'إظهارها عدا الاجتماعات الخاصة',
  'rooms.details_hidden': 'عدم إظهارها أبدًا (تظهر "محجوزة" فقط)',
  'rooms.details_shown': 'إظهارها دائمًا',
  'rooms.allow_booking': 'السماح بحجز الاجتماعات وإنهائها من الشاشة',
  'rooms.ics_read_only': 'تقويم ICS للقراءة فقط: تعرضه الشاشة دون إمكانية الحجز.',
  'rooms.save_room': 'حفظ إعدادات الغرفة',
  'rooms.test_room': 'قراءة التقويم الآن',
  'rooms.test_room_ok': 'اجتماعات اليوم والغد: {n}.',
  'rooms.now_busy': 'الغرفة مشغولة الآن.',
  'rooms.now_free': 'الغرفة متاحة الآن.',
  'rooms.add_room': 'إضافة غرفة',
  'rooms.source_ics': 'عنوان ICS (للقراءة فقط)',
  'rooms.no_connections': 'يمكن لمسؤول المؤسسة ربط Microsoft 365 أو Google من الإعدادات.',
  'rooms.find_rooms': 'البحث عن الغرف',
  'rooms.pick_found': 'اختر من الغرف ({n})…',
  'rooms.calendar_id': 'تقويم الغرفة (عنوان بريدها الإلكتروني)',
  'rooms.ics_url': 'عنوان ICS',
  'rooms.ics_hint': 'يُحفظ مشفّرًا ولا يظهر مرة أخرى. كل من لديه هذا العنوان يستطيع قراءة التقويم.',
  'rooms.room_name': 'اسم الغرفة',
  'rooms.create_room': 'إضافة الغرفة',
  'rooms.layout_auto': 'حسب الشاشة',
  'rooms.show_schedule': 'إظهار بقية اجتماعات اليوم',
  'rooms.language': 'اللغة على الشاشة',
  'rooms.language_auto': 'لغة الشاشة نفسها',
  'rooms.player_note': 'تظهر أزرار الحجز وزر "إنهاء الاجتماع" على شاشات اللمس التي تعمل بمشغّل Android أو الويب أو Raspberry Pi / Windows. تعرض الشاشات الأخرى الغرفة للقراءة فقط.',
  'rooms.room_name_ph': 'قاعة الإدارة',

  // ---- queue ----
  'queue.widget.queue': 'الطابور',
  'queue.dash.new_default': 'الطابور',
  'queue.widget.queue_hint': 'أنشئ الطوابير وأدرها من صفحة الرقم الحالي.',
  'queue.widget.pick': 'اختر طابورًا',
  'queue.widget.none': 'لا توجد طوابير بعد: أنشئ واحدًا من صفحة الرقم الحالي',
  'queue.widget.accent': 'الرقم',
  'queue.staff.call_ph': 'الرقم',
  'queue.widget.chime': 'تشغيل تنبيه صوتي عند نداء رقم',
  'queue.widget.chime_hint': 'متوقف افتراضيًا. نغمة قصيرة واحدة لكل رقم يُنادى دون تكرار. تعمل فقط عندما يكون صوت الطابور مفعّلًا، ولا تعمل أبدًا على شاشة صامتة أو شاشة تابعة في جدار فيديو. في متصفح الويب يجب السماح بالصوت (شاشة تم النقر عليها، أو ‎?autoplay_audio=1). لا تعرض شاشات Samsung SSSP3 هذه الأداة.',
  'queue.pub.title': 'رقمك',
  'queue.pub.your_number': 'رقمك',
  'queue.pub.title_mine': 'رقمك: {n}',
  'queue.pub.not_found': 'رابط الطابور هذا غير نشط.',
  'queue.pub.called': 'حان دورك الآن.',
  'queue.pub.passed': 'نودي على رقمك. يرجى التحدث إلى أحد الموظفين.',
  'queue.pub.next': 'أنت التالي',
  'queue.pub.ahead_one': 'أمامك رقم واحد تقريبًا',
  'queue.pub.ahead': 'الأرقام التي أمامك تقريبًا: {n}',
  'queue.pub.restarted': 'بدأ الطابور من جديد منذ أن أخذت هذا الرقم.',
  'queue.pub.take_new': 'أخذ رقم جديد',
  'queue.pub.note': 'أبقِ هذه الصفحة مفتوحة، فهي تتحدّث بنفسها. فتح الرابط من جديد اليوم يعرض الرقم نفسه.',
  'queue.staff.title': 'الموظفون',
  'queue.staff.err': 'لم تنجح العملية. حاول من جديد.',

  // ---- curbside ----
  'curbside.staff.err': 'لم تنجح العملية. حاول من جديد.',

  // ---- queue ----
  'queue.staff.sub': 'الأرقام الموزّعة اليوم: {issued} من {max}',
  'queue.staff.call': 'نداء رقم',
  'queue.staff.call_invalid': 'اكتب رقمًا لا يقل عن 1.',
  'queue.staff.sound': 'التنبيه الصوتي على الشاشات',
  'queue.dash.sound': 'التنبيه الصوتي على الشاشات',
  'queue.staff.start_day': 'بداية اليوم',
  'queue.staff.start_day_confirm': 'هل تريد بدء يوم جديد؟ تبدأ الأرقام من 1، وتُلغى كل الأرقام الموزّعة حتى الآن.',
  'queue.staff.waiting_one': 'واحد في الانتظار',
  'queue.staff.waiting': 'في الانتظار: {n}',

  // ---- platform ----
  'platform.host.tv_queue': 'في الانتظار: {n}',

  // ---- queue ----
  'queue.staff.log': 'النشاط الأخير',
  'queue.staff.offline': 'لا يوجد اتصال: تظهر آخر حالة معروفة.',
  'queue.staff.link_dead': 'لم يعد رابط الموظفين هذا صالحًا. اطلب رابطًا جديدًا.',

  // ---- curbside ----
  'curbside.staff.link_dead': 'لم يعد رابط الموظفين هذا صالحًا. اطلب رابطًا جديدًا.',

  // ---- queue ----
  'queue.log.next': 'التالي: نودي {n}',
  'queue.log.call': 'نودي {n}',
  'queue.log.reset': 'بداية اليوم: بدأت الأرقام من جديد',
  'queue.log.new_day': 'يوم جديد: بدأت الأرقام من جديد عند منتصف الليل',
  'queue.log.sound_on': 'تم تفعيل التنبيه الصوتي',
  'queue.log.sound_off': 'تم إيقاف التنبيه الصوتي',
  'queue.log.by_staff_link': 'رابط الموظفين',
  'queue.log.by_dashboard': 'لوحة التحكم',

  // ---- noc ----
  'noc.role.dashboard': 'لوحة التحكم',

  // ---- queue ----
  'queue.log.by_auto': 'تلقائي',
  'queue.log.empty': 'لا شيء اليوم بعد.',
  'queue.print.scan': 'امسح الرمز لتحصل على رقمك',
  'queue.dash.intro': 'يمسح العملاء رمز QR لأخذ رقم، ويضغط الموظفون على "التالي" من هاتف أو جهاز لوحي، وتعرض أداة الرقم الحالي الرقم على شاشاتك. تبدأ الأرقام من 1 كل يوم عند منتصف الليل، أو عندما يضغط الموظفون على "بداية اليوم".',
  'queue.dash.new': 'طابور جديد',
  'queue.dash.new_name': 'اسم الطابور (يراه العملاء والموظفون)',
  'queue.dash.empty': 'لا يوجد طابور بعد. أنشئ واحدًا لتحصل على رمز QR ورابط الموظفين.',
  'queue.dash.widget_hint': 'لعرض الرقم على شاشة، اضغط على "عرض على شاشة" في الطابور، أو أضف أداة الرقم الحالي بنفسك (الأدوات، أداة جديدة) وضعها في منطقة تخطيط أو قائمة تشغيل.',
  'queue.show.button': 'عرض على شاشة',

  // ---- curbside ----
  'curbside.show.button': 'عرض على شاشة',
  'curbside.show.title': 'عرض على شاشة',

  // ---- queue ----
  'queue.show.title': 'عرض {name} على شاشة',
  'queue.show.loading': 'جارٍ البحث عن أداة الرقم الحالي لهذا الطابور…',
  'queue.show.created': 'أُنشئت أداة الرقم الحالي لهذا الطابور: {name}.',
  'queue.show.found': 'لهذا الطابور أداة رقم حالي بالفعل: {name}.',
  'queue.show.widget_name': 'الرقم الحالي: {name}',
  'queue.show.pick': 'أضفها إلى قائمة التشغيل التي تعرضها شاشتك:',

  // ---- curbside ----
  'curbside.show.pick': 'أضفها إلى قائمة التشغيل التي تعرضها شاشتك:',

  // ---- queue ----
  'queue.show.hint': 'تُضاف بملء الشاشة. إذا كنت تستخدم تخطيطًا، فافتح قائمة التشغيل وانقلها إلى منطقة. لتغيير العنوان أو الألوان أو التنبيه، عدّل الأداة من صفحة الأدوات.',
  'queue.show.no_playlists': 'لا توجد قوائم تشغيل بعد. أنشئ واحدة وعيّنها للشاشة، ثم عد إلى هنا.',

  // ---- curbside ----
  'curbside.show.no_playlists': 'لا توجد قوائم تشغيل بعد. أنشئ واحدة وعيّنها للشاشة، ثم عد إلى هنا.',

  // ---- queue ----
  'queue.show.edit_widget': 'تعديل الأداة',

  // ---- curbside ----
  'curbside.show.edit_widget': 'تعديل الأداة',

  // ---- queue ----
  'queue.dash.sub': 'في الانتظار {waiting} · الموزّعة اليوم {issued} من {max} · {tz}',
  'queue.dash.sound_hint': 'يسري على كل أداة رقم حالي تعرض هذا الطابور وتنبيهها مفعّل.',
  'queue.dash.print': 'طباعة رمز QR',
  'queue.dash.copy_customer': 'نسخ رابط العملاء',

  // ---- curbside ----
  'curbside.dash.copy_customer': 'نسخ رابط العملاء',

  // ---- queue ----
  'queue.dash.staff_link': 'رابط الموظفين',

  // ---- curbside ----
  'curbside.dash.staff_link': 'رابط الموظفين',

  // ---- queue ----
  'queue.dash.staff_link_hint': 'افتحه على هاتف أو جهاز لوحي مشترك لإدارة الطابور دون حساب. كل من لديه الرابط يستطيع نداء الأرقام: استبدله إذا تسرّب.',
  'queue.dash.staff_off': 'رابط الموظفين متوقف.',

  // ---- curbside ----
  'curbside.dash.staff_off': 'رابط الموظفين متوقف.',

  // ---- queue ----
  'queue.dash.make_staff': 'إنشاء رابط للموظفين',

  // ---- curbside ----
  'curbside.dash.make_staff': 'إنشاء رابط للموظفين',

  // ---- queue ----
  'queue.dash.revoke': 'إيقاف',

  // ---- curbside ----
  'curbside.dash.revoke': 'إيقاف',

  // ---- corp ----
  'corp.where.disable': 'إيقاف',

  // ---- queue ----
  'queue.dash.rotate_confirm': 'هل تريد استبدال رابط الموظفين؟ يتوقف الحالي عن العمل فورًا.',

  // ---- curbside ----
  'curbside.dash.rotate_confirm': 'هل تريد استبدال رابط الموظفين؟ يتوقف الحالي عن العمل فورًا.',

  // ---- queue ----
  'queue.dash.revoke_confirm': 'هل تريد إيقاف رابط الموظفين؟ يتوقف عن العمل فورًا.',

  // ---- curbside ----
  'curbside.dash.revoke_confirm': 'هل تريد إيقاف رابط الموظفين؟ يتوقف عن العمل فورًا.',

  // ---- queue ----
  'queue.dash.f_tz': 'المنطقة الزمنية (تبدأ الأرقام من جديد عند منتصف الليل فيها)',
  'queue.dash.f_tz_hint': 'اسم IANA مثل Asia/Riyadh أو Africa/Cairo.',

  // ---- curbside ----
  'curbside.dash.f_tz_hint': 'اسم IANA مثل Asia/Riyadh أو Africa/Cairo.',

  // ---- queue ----
  'queue.dash.f_max': 'أقصى عدد للأرقام في اليوم (من 1 إلى 9999)',
  'queue.dash.rotate_customer': 'رمز QR جديد',
  'queue.dash.rotate_customer_confirm': 'هل تريد إنشاء رابط ورمز QR جديدين للعملاء؟ تتوقف الرموز المطبوعة عن العمل ويجب طباعتها من جديد.',
  'queue.dash.delete': 'حذف الطابور',
  'queue.dash.delete_confirm': 'هل تريد حذف "{name}"؟ يتوقف رمز QR ورابط الموظفين عن العمل، وتعرض الأدوات المرتبطة به شرطة.',
  'queue.dash.qr_failed': 'تعذّر رسم رمز QR',
  'queue.dash.popup_blocked': 'اسمح بالنوافذ المنبثقة لهذا الموقع لطباعة رمز QR.',

  // ---- curbside ----
  'curbside.widget.location': 'موقع الاستلام',
  'curbside.widget.location_hint': 'أنشئ المواقع وغيّر النصوص التي تعرضها هذه الأداة من صفحة الاستلام من السيارة.',
  'curbside.widget.pick': 'اختر موقعًا',
  'curbside.widget.none': 'لا توجد مواقع بعد: أنشئ واحدًا من صفحة الاستلام من السيارة',
  'curbside.widget.rows': 'أقصى عدد للسيارات المعروضة معًا (من 1 إلى 20)',
  'curbside.widget.accent': 'الطلب في الطريق',
  'curbside.staff.status_seen': 'الطلب في الطريق',
  'curbside.widget.chime': 'تشغيل تنبيه صوتي',
  'curbside.widget.when_ack': 'عندما يضغط الموظفون على "استلمنا إشعارك"',
  'curbside.widget.when_arrive': 'عندما تصل سيارة',
  'curbside.widget.when_both': 'كلاهما',
  'curbside.widget.chime_hint': 'متوقف افتراضيًا. نغمة قصيرة واحدة لكل تغيير دون تكرار، ولا تعمل للسيارات الموجودة في القائمة عند بدء الشاشة. تستخدم مسار الصوت نفسه لتنبيه الرقم الحالي: لا تعمل أبدًا على شاشة صامتة أو شاشة تابعة في جدار فيديو، وفي متصفح الويب يجب السماح بالصوت (شاشة تم النقر عليها، أو ‎?autoplay_audio=1).',
  'curbside.pub.title': 'الاستلام من السيارة',
  'curbside.pub.not_found': 'رابط الاستلام هذا غير نشط.',
  'curbside.pub.need_order': 'اكتب رقم طلبك.',
  'curbside.pub.slow_down': 'عدد كبير من عمليات تسجيل الوصول من هذه الشبكة الآن. انتظر دقيقة ثم حاول من جديد.',
  'curbside.pub.cancel_confirm': 'هل تريد إلغاء تسجيل وصولك؟',
  'curbside.pub.open_limit': 'سُجّل وصول سيارتين من هذه الشبكة هنا بالفعل. تفضل بالدخول أو اسأل أحد الموظفين.',
  'curbside.staff.sub': 'في الانتظار {waiting} · المكتملة اليوم {done}',
  'curbside.staff.empty': 'لا توجد سيارات في الانتظار.',
  'curbside.staff.spot': 'الموقف',
  'curbside.staff.ack': 'استلمنا إشعارك',
  'curbside.staff.just_now': 'وصلت الآن',
  'curbside.staff.min_one': 'دقيقة واحدة',
  'curbside.staff.min': '{n} د',
  'curbside.staff.sound_off': 'صوت السيارات الجديدة: متوقف',
  'curbside.staff.sound_on': 'صوت السيارات الجديدة: مفعّل',
  'curbside.staff.offline': 'لا يوجد اتصال: تظهر آخر قائمة معروفة.',
  'curbside.print.scan': 'امسح الرمز بكاميرا هاتفك، واكتب رقم طلبك، ثم اضغط على "وصلت".',
  'curbside.show.loading': 'جارٍ البحث عن أداة الاستلام لهذا الموقع…',
  'curbside.show.created': 'أُنشئت أداة استلام لهذا الموقع: {name}.',
  'curbside.show.found': 'لهذا الموقع أداة استلام بالفعل: {name}.',
  'curbside.show.widget_name': 'الاستلام: {name}',
  'curbside.show.hint': 'تُضاف بملء الشاشة. إذا كنت تستخدم تخطيطًا، فافتح قائمة التشغيل وانقلها إلى منطقة. لتغيير الألوان أو التنبيه، عدّل الأداة من صفحة الأدوات.',
  'curbside.dash.intro': 'لكل موقف سيارات رمز QR. يمسحه العميل ويكتب رقم طلبه ويضغط على "وصلت"، فيرى الموظفون السيارة على هاتف أو جهاز لوحي أو هنا، ويضغطون على "استلمنا إشعارك" ثم "تم". وتعرض أداة الاستلام السيارات على شاشاتك. تُغلق التسجيلات المفتوحة عند منتصف الليل.',
  'curbside.dash.new': 'موقع جديد',
  'curbside.dash.new_name': 'اسم الموقع (يراه العملاء والموظفون)',
  'curbside.dash.new_spots': 'كم عدد المواقف؟ اكتب رقمًا (المواقف من 1 إلى N)، أو أسماء المواقف وبينها فواصل (مثل A1, A2, B1).',
  'curbside.dash.empty': 'لا يوجد موقع استلام بعد. أنشئ واحدًا لتحصل على رموز QR ورابط الموظفين.',
  'curbside.dash.widget_hint': 'لعرض السيارات على شاشة، اضغط على "عرض على شاشة" في الموقع، أو أضف أداة الاستلام بنفسك (الأدوات، أداة جديدة) وضعها في منطقة تخطيط أو قائمة تشغيل.',
  'curbside.dash.sub': 'في الانتظار {waiting} · المكتملة اليوم {done} · المواقف {spots} · {tz}',
  'curbside.dash.print': 'طباعة رموز QR',
  'curbside.dash.qr_failed': 'تعذّر رسم رموز QR',
  'curbside.dash.popup_blocked': 'اسمح بالنوافذ المنبثقة لهذا الموقع لطباعة رموز QR.',
  'curbside.dash.staff_link_hint': 'افتحه على هاتف أو جهاز لوحي مشترك لرؤية السيارات دون حساب. كل من لديه الرابط يستطيع تأكيد السيارات وإنهاءها: استبدله إذا تسرّب.',
  'curbside.dash.f_tz': 'المنطقة الزمنية (تُغلق التسجيلات المفتوحة عند منتصف الليل فيها)',
  'curbside.dash.f_spots': 'مواقف السيارات',
  'curbside.dash.f_spots_hint': 'أسماء المواقف، وبينها فواصل أو واحد في كل سطر (حتى 200، وبحد أقصى 12 حرفًا لكل منها). اطبع رموز QR من جديد بعد أي تغيير.',
  'curbside.dash.f_count': 'أو رقّمها من 1 إلى',
  'curbside.dash.f_count_make': 'تعبئة',
  'curbside.dash.f_count_invalid': 'اختر عددًا من 1 إلى 200.',
  'curbside.dash.rotate_customer': 'رموز QR جديدة',
  'curbside.dash.rotate_customer_confirm': 'هل تريد إنشاء رابط ورموز QR جديدة للعملاء؟ تتوقف الرموز المطبوعة عن العمل ويجب طباعتها من جديد.',
  'curbside.dash.delete': 'حذف الموقع',
  'curbside.dash.delete_confirm': 'هل تريد حذف "{name}"؟ تتوقف رموز QR ورابط الموظفين عن العمل، ولا تعرض الأدوات المرتبطة به شيئًا.',
  'curbside.dash.texts': 'نصوص صفحة العميل والشاشات',
  'curbside.dash.texts_hint': 'اترك الحقل فارغًا لاستخدام النص الافتراضي الظاهر فيه. نص عادي فقط. في الرسائل يُستبدل {spot} و{order} بالموقف ورقم الطلب.',
  'curbside.dash.texts_customer': 'صفحة العميل',
  'curbside.dash.texts_widget': 'أداة الشاشة',
  'curbside.dash.texts_save': 'حفظ النصوص',
  'curbside.dash.texts_reset': 'استخدام كل النصوص الافتراضية',
  'curbside.dash.texts_reset_confirm': 'هل تريد إعادة كل نصوص صفحة العميل والشاشات إلى الافتراضي؟',
  'curbside.text.intro': 'التعليمات',
  'curbside.text.spot_label': 'تسمية الموقف',
  'curbside.text.choose_spot': 'اختيار الموقف (إذا لم يكن في الرابط)',
  'curbside.text.order_label': 'تسمية رقم الطلب',
  'curbside.text.note_label': 'تسمية الملاحظة',
  'curbside.text.button': 'زر تسجيل الوصول',
  'curbside.text.waiting': 'الرسالة أثناء الانتظار',
  'curbside.text.seen': 'الرسالة بعد ضغط الموظفين على "استلمنا إشعارك"',
  'curbside.text.done': 'الرسالة عند الانتهاء',
  'curbside.text.spot_taken': 'رسالة الموقف المشغول',
  'curbside.text.cancel': 'زر الإلغاء',
  'curbside.text.cancelled': 'الرسالة بعد الإلغاء',
  'curbside.text.again': 'زر تسجيل الوصول من جديد',
  'curbside.text.keep_open': 'ملاحظة إبقاء الصفحة مفتوحة',
  'curbside.text.widget_order': 'قبل رقم الطلب',
  'curbside.text.widget_spot': 'قبل الموقف',
  'curbside.text.widget_waiting': 'الحالة: في الانتظار',
  'curbside.text.widget_seen': 'الحالة: تم التأكيد',
  'curbside.text.widget_empty': 'عند عدم وجود سيارات',

  // ---- menu ----
  'menu.start_from': 'ابدأ من مثال جاهز، أو أنشئ قائمتك أدناه:',
  'menu.starter.cafe': 'مقهى',
  'menu.starter.burger': 'مطعم برجر',
  'menu.starter.bar': 'مشروبات',
  'menu.theme.chalkboard': 'سبورة',
  'menu.accent': 'اللون المميز',

  // ---- social ----
  'social.w_accent': 'اللون المميز',

  // ---- menu ----
  'menu.columns_auto': 'حسب الشاشة',
  'menu.text_size': 'حجم النص',
  'menu.currency': 'العملة',
  'menu.decimals': 'الخانات العشرية',
  'menu.price_labels': 'أعمدة الأسعار (اختياري)',
  'menu.price_labels_hint': 'لعدة أسعار لكل صنف، مثل "صغير, كبير". أدخل الأسعار بالترتيب نفسه.',
  'menu.currency_after': 'العملة بعد السعر (12.00 €)',
  'menu.show_images': 'إظهار الصور',
  'menu.show_descriptions': 'إظهار الأوصاف',
  'menu.sold_out_items': 'الأصناف النافدة:',
  'menu.sold_out_mark': 'إظهارها كنافدة',
  'menu.sold_out_hide': 'إخفاؤها',
  'menu.page_seconds': 'الثواني لكل صفحة:',
  'menu.logo': 'الشعار',

  // ---- signs ----
  'signs.brand.logo': 'الشعار',

  // ---- menu ----
  'menu.background': 'صورة الخلفية',
  'menu.footer': 'التذييل',

  // ---- signs ----
  'signs.field.footer': 'التذييل',

  // ---- menu ----
  'menu.footer_ph': 'يرجى إخبارنا بأي حساسية غذائية',
  'menu.choose_image': 'اختيار صورة',
  'menu.items_from': 'مصدر الأصناف',
  'menu.items_from_editor': 'هذا المحرر',
  'menu.items_from_ds': 'مصدر البيانات: {name}',
  'menu.ds_hint': 'صف لكل صنف. تُعرف الأعمدة من عناوينها: section وitem (أو name) وprice (أو price_1 وprice_2…) وdescription وtags وsold_out وimage وshow_from وshow_until. تصل تعديلات الجدول إلى الشاشات عند المزامنة التالية.',
  'menu.add_section': '+ إضافة قسم',
  'menu.section_name': 'القسم، مثل المقبلات',
  'menu.section_note': 'ملاحظة، مثل: يُقدَّم حتى 3 م',
  'menu.delete_section': 'حذف القسم',
  'menu.confirm_delete_section': 'هل تريد حذف القسم "{name}" وأصنافه؟',
  'menu.add_item': '+ إضافة صنف',
  'menu.item_price': 'السعر (أو الأسعار)',
  'menu.item_tags_hint': 'v, vg, gf, df, n, h, spicy, new, popular، أو كلماتك الخاصة',
  'menu.remove_photo': 'هل تريد إزالة هذه الصورة؟',
  'menu.sold_out': 'نفدت الكمية',
  'menu.price_labels_ph': 'صغير, كبير',
  'menu.number_locale': 'صيغة الأرقام',

  // ---- pos ----
  'pos.locale': 'صيغة الأرقام',

  // ---- menu ----
  'menu.number_locale_hint': 'رمز لغة مثل ar-EG أو de-DE. الفارغ: حسب لغة كل شاشة (1,299.99 أو 1 299,99).',

  // ---- signs ----
  'signs.task_desc': 'اختر تصميمًا جاهزًا واكتب نصك وضعه على شاشة',
  'signs.pick_title': 'ما نوع اللافتة؟',
  'signs.pick_lead': 'اختر تصميمًا. يمكنك تغيير كل كلمة في الخطوة التالية.',
  'signs.shape': 'شكل الشاشة',
  'signs.preview': 'معاينة لافتتك',
  'signs.optional': '(اختياري)',

  // ---- migrate ----
  'migrate.optional': '(اختياري)',

  // ---- signs ----
  'signs.more': 'خيارات أخرى',
  'signs.colors': 'الألوان',
  'signs.brand.colors': 'الألوان',
  'signs.colors_reset': 'استخدام ألوان التصميم الأصلية',
  'signs.row_add': 'إضافة سطر',
  'signs.row_remove': 'إزالة هذا السطر',
  'signs.lines_hint_one': 'سطر واحد كحد أقصى.',
  'signs.lines_hint_other': 'حتى {n} سطر، عنصر في كل سطر.',
  'signs.lines_hint_two': 'حتى سطرين، عنصر في كل سطر.',
  'signs.lines_hint_few': 'حتى {n} أسطر، عنصر في كل سطر.',
  'signs.lines_hint_many': 'حتى {n} سطرًا، عنصر في كل سطر.',
  'signs.next_screens': 'التالي: اختيار الشاشات',
  'signs.show_on': 'عرضها على {name}',
  'signs.save_btn': 'حفظ اللافتة',
  'signs.where_title': 'ما الشاشات التي ستعرضها؟',
  'signs.where_hint': 'لا تحدد أي شاشة لحفظ اللافتة لوقت لاحق فقط.',
  'signs.show_btn': 'عرضها',

  // ---- news ----
  'news.simple.show_btn': 'عرضها',

  // ---- signs ----
  'signs.how_add_desc': 'تُضاف اللافتة إلى ما تعرضه الشاشة حاليًا.',
  'signs.how_replace_desc': 'لن تعرض الشاشات المختارة سوى هذه اللافتة.',
  'signs.err.load': 'تعذّر تحميل تصاميم اللافتات. حاول من جديد.',
  'signs.err.save': 'تعذّر حفظ اللافتة. حاول من جديد.',
  'signs.err.required': 'املأ الحقل "{field}".',
  'signs.err.too_long': 'النص في "{field}" طويل جدًا.',
  'signs.err.too_many_rows': 'عدد الأسطر في "{field}" كبير جدًا.',
  'signs.err.too_many_lines': 'عدد الأسطر في "{field}" كبير جدًا.',
  'signs.err.invalid': 'القيمة في "{field}" غير صالحة.',
  'signs.err.assign': 'حُفظت اللافتة، لكن تعذّر وضعها على شاشة: {reason}',
  'signs.done.saved_title': 'تم حفظ اللافتة',
  'signs.done.saved': 'تم حفظ لافتتك. أضفها إلى شاشة في أي وقت.',
  'signs.done.no_screens': 'أضف شاشة، واللافتة جاهزة لتظهر عليها.',
  'signs.done.live_one': 'لافتتك معروضة على شاشة واحدة.',
  'signs.done.live_other': 'لافتتك معروضة على {n} شاشة.',
  'signs.done.live_two': 'لافتتك معروضة على شاشتين.',
  'signs.done.live_few': 'لافتتك معروضة على {n} شاشات.',
  'signs.done.edit_later': 'لتغييرها لاحقًا، أنشئها هنا من جديد، أو عدّلها بدقة من الشرائح (العرض المتقدم).',
  'signs.done.back_slides': 'العودة إلى الشرائح',

  // ---- translate ----
  'translate.back_slides': 'العودة إلى الشرائح',

  // ---- signs ----
  'signs.done.another': 'إنشاء لافتة أخرى',
  'signs.done.open_slides': 'فتح الشرائح',
  'signs.new_from_template': 'جديد من قالب',
  'signs.slides_modal_hint': 'هل تريد لافتة جاهزة: عروض أو ساعات عمل أو تخفيضات؟',
  'signs.onboarding_hint': 'ليست لديك صور جاهزة؟ أنشئ لافتة حقيقية من تصميم جاهز في نحو دقيقة.',
  'signs.brand.menu': 'علامتك التجارية',
  'signs.brand.title': 'هوية العلامة التجارية',
  'signs.brand.intro': 'اسم نشاطك وشعارك وألوانك وخطك. تبدأ بها كل لافتة جديدة.',
  'signs.brand.cta': 'تُستخدم علامتك التجارية في كل لافتة تنشئها.',
  'signs.brand.using': 'تستخدم اللافتات علامتك: {name}.',
  'signs.brand.your_brand': 'ألوانك وشعارك',
  'signs.brand.none': 'نصيحة: أضف شعارك وألوانك مرة واحدة لتستخدمها كل اللافتات.',
  'signs.brand.edit': 'تعديل العلامة',
  'signs.brand.set_up': 'إعداد علامتك التجارية',
  'signs.brand.read_only': 'يمكنك الاطلاع على هوية العلامة. اطلب من مسؤول أو محرر في مساحة العمل تغييرها.',
  'signs.brand.name': 'اسم النشاط',
  'signs.field.business': 'اسم النشاط',
  'signs.brand.no_logo': 'لا يوجد شعار بعد',
  'signs.brand.logo_upload': 'رفع شعار',
  'signs.brand.logo_change': 'تغيير الشعار',
  'signs.brand.logo_hint': 'صورة PNG بخلفية شفافة تبدو الأفضل على كل الألوان.',
  'signs.brand.color2': 'اللون المميز',
  'signs.field.accent': 'اللون المميز',
  'signs.brand.color3': 'لون إضافي',
  'signs.brand.color_none': 'غير محدد',

  // ---- energy ----
  'energy.country_none': 'غير محدد',

  // ---- signs ----
  'signs.brand.color_clear': 'مسح هذا اللون',
  'signs.brand.colors_hint': 'يُختار لون النص تلقائيًا ليبقى مقروءًا دائمًا.',
  'signs.brand.font': 'خط العنوان',
  'signs.brand.font_default': 'خط كل تصميم',
  'signs.brand.font_sample': 'عنوانك هنا',
  'signs.brand.save': 'حفظ الهوية',
  'signs.brand.saved': 'تم حفظ هوية العلامة',
  'signs.brand.unsaved': 'لم تُحفظ بعد، اضغط على "حفظ الهوية".',
  'signs.option.WPA': 'WPA / WPA2 / WPA3 (معظم الشبكات)',
  'signs.option.WEP': 'WEP (الشبكات القديمة)',
  'signs.option.nopass': 'بلا كلمة مرور',
  'signs.field.subtitle': 'السطر أسفل العنوان',
  'signs.field.items': 'الأصناف والأسعار',
  'signs.field.show_logo': 'إظهار شعاري',
  'signs.field.big': 'رقم أو كلمة كبيرة',
  'signs.field.cta': 'نص الزر',
  'signs.field.rows': 'الأسطر',
  'signs.field.note': 'ملاحظة صغيرة',
  'signs.field.message': 'الرسالة',

  // ---- auto ----
  'auto.f.message': 'الرسالة',

  // ---- emergency_now ----
  'emergency_now.message': 'الرسالة',

  // ---- signs ----
  'signs.field.info_label': 'تسمية المعلومة',
  'signs.field.info': 'معلومات إضافية',
  'signs.field.eyebrow': 'عنوان صغير',
  'signs.field.roles': 'الوظائف',
  'signs.field.apply': 'طريقة التقديم',
  'signs.field.url': 'رابط (يظهر كرمز QR)',
  'signs.field.reopen': 'موعد إعادة الافتتاح',
  'signs.field.network': 'اسم الشبكة',
  'signs.field.security': 'نوع أمان الشبكة',
  'signs.field.network_label': 'تسمية اسم الشبكة',
  'signs.field.password_label': 'تسمية كلمة المرور',
  'signs.field.extra': 'لون إضافي',
  'signs.field.target': 'العد التنازلي حتى',
  'signs.field.done': 'الرسالة عند حلول الموعد',
  'signs.field.show_clock': 'إظهار الوقت',
  'signs.field.caption': 'نص الرابط الظاهر',
  'signs.tpl.specials.name': 'عروض اليوم',
  'signs.sample.specials.title': 'عروض اليوم',
  'signs.tpl.sale.name': 'تخفيضات أو عرض',
  'signs.tpl.hours.name': 'ساعات العمل',
  'signs.sample.hours.title': 'ساعات العمل',
  'signs.tpl.welcome.name': 'ترحيب',
  'signs.tpl.event.name': 'فعالية أو أمسية',
  'signs.tpl.announcement.name': 'إعلان',
  'signs.tpl.hiring.name': 'وظائف شاغرة',
  'signs.tpl.closure.name': 'إغلاق العطلة',
  'signs.tpl.wifi.name': 'Wi-Fi',
  'signs.sample.welcome.info_label': 'Wi-Fi',
  'signs.tpl.safety.name': 'تنبيه سلامة',
  'signs.sample.safety.label': 'تنبيه سلامة',
  'signs.tpl.celebration.name': 'عيد ميلاد أو احتفال',
  'signs.tpl.reception.name': 'غرفة أو استقبال',
  'signs.tpl.qr.name': 'امسح رمز QR',
  'signs.tpl.specials.f.items': 'أصناف القائمة وأسعارها',
  'signs.tpl.specials.row_label': 'طبق أو مشروب',
  'signs.tpl.hours.f.rows': 'الأيام والأوقات',
  'signs.tpl.hours.row_label': 'اليوم أو الأيام',
  'signs.tpl.hours.row_value': 'الساعات',

  // ---- support ----
  'support.issue_hours': 'الساعات',

  // ---- signs ----
  'signs.tpl.celebration.f.eyebrow': 'التهنئة',
  'signs.tpl.hiring.f.roles': 'الوظائف (واحدة في كل سطر)',
  'signs.tpl.hiring.f.url': 'رابط التقديم (اختياري، يظهر كرمز QR)',
  'signs.tpl.qr.f.url': 'رابط رمز QR',
  'signs.tpl.safety.f.body': 'التعليمات (واحدة في كل سطر)',
  'signs.tpl.safety.f.label': 'نص الشريط العلوي',
  'signs.tpl.welcome.f.info': 'معلومات إضافية (مثل اسم شبكة Wi-Fi)',
  'signs.tpl.announcement.f.label': 'التسمية (مثل: تنبيه)',
  'signs.tpl.sale.f.cta': 'نص الزر (مثل: اسأل عند الكاشير)',
  'signs.sample.specials.business': 'مقهى الزاوية',
  'signs.sample.specials.subtitle': 'نحضّره طازجًا كل صباح في مطبخنا.',
  'signs.sample.specials.items': "فلات وايت|3.20\nكيك الموز|2.80\nتوست الأفوكادو|7.50\nشوربة اليوم|5.90\nتارت الليمون|3.60",
  'signs.sample.sale.big': '20%',
  'signs.sample.sale.title': 'تخفيضات نهاية الأسبوع',
  'signs.sample.sale.details': 'على كل حبوب القهوة وأدوات التحضير. يومي الجمعة والسبت.',
  'signs.sample.sale.cta': 'اسأل عند الكاشير',
  'signs.sample.hours.rows': "الأحد – الخميس|7:30 – 18:00\nالسبت|8:30 – 17:00\nالجمعة|مغلق",
  'signs.sample.welcome.title': 'أهلًا وسهلًا!',
  'signs.sample.welcome.message': 'اطلب من الكاشير وسنحضر طلبك إلى طاولتك.',
  'signs.sample.welcome.info': 'CornerCafe-Guest',
  'signs.sample.wifi.network': 'CornerCafe-Guest',
  'signs.sample.event.eyebrow': 'كل خميس',
  'signs.sample.event.title': 'أمسية موسيقية',
  'signs.sample.event.details': 'من الساعة 8 م · الدخول مجاني',
  'signs.sample.announcement.label': 'تنبيه',

  // ---- platform ----
  'platform.att.col_notice': 'تنبيه',
  'platform.cleanup.col_notice': 'تنبيه',

  // ---- signs ----
  'signs.sample.announcement.title': 'موقف السيارات مغلق يوم الاثنين',
  'signs.sample.announcement.body': 'تبدأ أعمال الرصف الساعة 7 ص. يرجى استخدام الموقف العام في شارع المحطة، وهو مجاني لعملائنا طوال اليوم.',
  'signs.sample.announcement.footer': 'شكرًا لتفهمكم',
  'signs.sample.hiring.title': 'نبحث عن موظفين',
  'signs.sample.hiring.roles': "باريستا\nمساعد مطبخ\nمشرف وردية نهاية الأسبوع",
  'signs.sample.hiring.apply': 'اسأل عند الكاشير أو امسح الرمز للتقديم',
  'signs.sample.closure.title': 'مغلق بمناسبة العطلة',
  'signs.sample.closure.dates': '24 ديسمبر – 1 يناير',
  'signs.sample.closure.message': 'شكرًا لكم على عام رائع. نراكم قريبًا!',
  'signs.sample.closure.reopen': 'نعود يوم الجمعة 2 يناير',
  'signs.sample.wifi.title': 'Wi-Fi مجاني',
  'signs.sample.wifi.password': 'coffee2026',
  'signs.sample.wifi.note': 'امسح الرمز بكاميرا هاتفك للاتصال',
  'signs.sample.safety.title': 'ارتداء الخوذة إلزامي بعد هذه النقطة',
  'signs.sample.safety.body': "أبلغ مكتب الموقع عن أي خطر\nيجب مرافقة الزوار في كل الأوقات",
  'signs.sample.celebration.eyebrow': 'عيد ميلاد سعيد',
  'signs.sample.celebration.name': 'مريم',
  'signs.sample.celebration.message': 'من كل فريق مقهى الزاوية',
  'signs.sample.countdown.title': 'الافتتاح الكبير بعد',
  'signs.sample.countdown.done': 'افتتحنا!',
  'signs.sample.countdown.subtitle': 'السبت 10 ص · 12 شارع السوق',
  'signs.sample.reception.title': 'قاعة الميناء',
  'signs.sample.reception.subtitle': 'الاجتماع الأسبوعي لفريق المنتج · 10:00 – 11:30',
  'signs.sample.reception.rows': "الطابق|2\nالمضيف|آمنة علي\nWi-Fi|Guest",
  'signs.sample.qr.title': 'شاهد قائمتنا الكاملة',
  'signs.sample.qr.message': 'وجّه كاميرا هاتفك نحو الرمز.',
  'signs.sample.qr.url': 'https://example.com/menu',
  'signs.sample.qr.caption': 'example.com/menu',
  'signs.community_title': 'قوالب المجتمع',
  'signs.community_none': 'لا توجد قوالب مجتمع تناسب هذا الشكل بعد.',
  'signs.community_browse': 'تصفّح قوالب المجتمع',
  'signs.done.edit_later_widget': 'محفوظة في صفحة الأدوات، ويمكنك تغييرها من هناك لاحقًا.',
  'signs.publish_note': 'إنشاء لافتة: {name}',

  // ---- campaign ----
  'campaign.add_btn': 'إضافة تخطيط',
  'campaign.add_hint': 'اعرض تخطيطًا كاملًا (لكل منطقة محتواها) كعنصر واحد، ثم انتقل إلى العنصر التالي.',
  'campaign.add_title': 'إضافة تخطيط',
  'campaign.edit_title': 'ما تعرضه كل منطقة',
  'campaign.zones_heading': 'ما تعرضه كل منطقة',
  'campaign.add_intro': 'يملأ التخطيط الشاشة للمدة التي تحددها، ثم تنتقل قائمة التشغيل إلى عنصر بملء الشاشة أو إلى تخطيط آخر.',
  'campaign.duration': 'مدة عرض التخطيط (بالثواني)',
  'campaign.duration_in_row': 'غيّر مدة ظهوره من سطره في قائمة التشغيل.',
  'campaign.zone_plays': 'ما تعرضه المنطقة {name}',
  'campaign.zone_items_here': 'العناصر الموضوعة في هذه المنطقة',
  'campaign.zone_items_hint': '"العناصر الموضوعة في هذه المنطقة": أضف محتوى إلى قائمة التشغيل هذه واختر له هذه المنطقة من سطره.',
  'campaign.zone_playlist': 'قائمة تشغيل',
  'campaign.layout_missing': 'حُذف هذا التخطيط، لذا يتم تخطي العنصر.',
  'campaign.item_name': 'التخطيط: {name}',

  // ---- corp ----
  'corp.preview.layout': 'التخطيط: {name}',

  // ---- campaign ----
  'campaign.zone_for_item': 'مكان عرض هذا العنصر',
  'campaign.zone_full_step': 'ملء الشاشة (خطوة مستقلة)',
  'campaign.toast_saved': 'تم الحفظ. انشر التغييرات لتصل إلى الشاشات.',
  'campaign.banner_title': 'تتنقل قائمة التشغيل هذه بين عدة تخطيطات',
  'campaign.banner_screens_one': 'تُعرض على شاشة واحدة.',
  'campaign.banner_screens_other': 'تُعرض على {n} شاشة.',
  'campaign.banner_screens_two': 'تُعرض على شاشتين.',
  'campaign.banner_screens_few': 'تُعرض على {n} شاشات.',
  'campaign.banner_no_screens': 'لا تعرضها أي شاشة بعد.',
  'campaign.banner_simple_one': 'شاشة واحدة تعرض نسخة مبسطة:',
  'campaign.banner_simple_other': '{n} شاشة تعرض نسخة مبسطة:',
  'campaign.banner_simple_two': 'شاشتان تعرضان نسخة مبسطة:',
  'campaign.banner_simple_few': '{n} شاشات تعرض نسخة مبسطة:',
  'campaign.banner_simple_hint': 'لا يستطيع مشغّلها التنقل بين التخطيطات بعد (أو أنها ضمن جدار فيديو)، فتعرض العناصر بملء الشاشة والمنطقة الرئيسية من كل تخطيط بملء الشاشة. تحديث تطبيق المشغّل يحل ذلك إن توفّر تحديث.',
  'campaign.step_layout': '{name} (المناطق {zones}، العناصر {items})',
  'campaign.step_secs': '{n} ث',

  // ---- corp ----
  'corp.sec': '{n} ث',

  // ---- noc ----
  'noc.kv.seconds': '{n} ث',

  // ---- campaign ----
  'campaign.forecast_steps': 'التخطيطات والعناصر بالترتيب',
  'campaign.forecast_fallback_items': 'نسخة مبسطة (للمشغّلات الأقدم)',
  'campaign.forecast_zone_list': 'لا يستطيع مشغّل هذه الشاشة التنقل بين التخطيطات، لكن هذه القائمة تخطيط واحد، فيعرضه بكل مناطقه كأي قائمة ذات تخطيط.',
  'campaign.forecast_fallback': 'لا يستطيع مشغّل هذه الشاشة التنقل بين التخطيطات، فيعرض النسخة المبسطة من هذه القائمة: العناصر بملء الشاشة والمنطقة الرئيسية من كل تخطيط بملء الشاشة.',

  // ---- smart ----
  'smart.title': 'قواعد القائمة الذكية',
  'smart.title_new': 'قواعد "{name}"',

  // ---- grouprules ----
  'grouprules.title': 'قواعد "{name}"',

  // ---- smart ----
  'smart.title_edit': 'تعديل قواعد "{name}"',
  'smart.intro': 'حدد المحتوى الذي تعرضه هذه القائمة. يُضاف إليها تلقائيًا كل ما يطابق القواعد في مكتبتك، وتتحدّث بنفسها عند إضافة محتوى أو وسمه أو انتهاء صلاحيته أو حذفه.',
  'smart.match_prefix': 'تضمين المحتوى الذي يطابق',
  'smart.match_all': 'كل',
  'smart.match_any': 'أيًا من',
  'smart.match_suffix': 'هذه القواعد:',
  'smart.add_rule': '+ إضافة قاعدة',
  'smart.remove_rule': 'إزالة القاعدة',
  'smart.sort_name': 'حسب الاسم',
  'smart.limit': 'بحد أقصى',
  'smart.image_duration': 'مدة عرض كل صورة',
  'smart.no_folders': 'لا توجد مجلدات بعد',
  'smart.ph_tag': 'وسم، مثل lobby',
  'smart.ph_meta_key': 'مفتاح، مثل store',
  'smart.ph_meta_value': 'القيمة',
  'smart.ph_name': 'جزء من اسم الملف',
  'smart.field.meta': 'تفصيل',
  'smart.field.name': 'اسم الملف',
  'smart.op.eq': 'يساوي',
  'smart.op.neq': 'لا يساوي',
  'smart.op.contains': 'يحتوي على',

  // ---- grouprules ----
  'grouprules.op.contains': 'يحتوي على',

  // ---- smart ----
  'smart.op.not_contains': 'لا يحتوي على',
  'smart.op.exists': 'له قيمة',
  'smart.op.missing': 'بلا قيمة',
  'smart.op.in': 'هو (أو داخله)',
  'smart.type.other': 'أخرى',

  // ---- player_debug ----
  'player_debug.family_misc': 'أخرى',

  // ---- smart ----
  'smart.sum.tag.has': 'يحمل الوسم ‎#{value}',
  'smart.sum.tag.lacks': 'لا يحمل الوسم ‎#{value}',
  'smart.sum.meta.eq': '{key} = {value}',
  'smart.sum.meta.neq': '{key} ≠ {value}',
  'smart.sum.meta.contains': '{key} يحتوي على "{value}"',
  'smart.sum.meta.exists': '{key} له قيمة',
  'smart.sum.meta.missing': '{key} بلا قيمة',
  'smart.sum.type.is': 'النوع {value}',
  'smart.sum.type.not': 'النوع ليس {value}',
  'smart.sum.folder.in': 'في المجلد {value}',
  'smart.sum.folder.not_in': 'ليس في المجلد {value}',
  'smart.sum.name.contains': 'الاسم يحتوي على "{value}"',

  // ---- grouprules ----
  'grouprules.sum.name.contains': 'الاسم يحتوي على "{value}"',

  // ---- smart ----
  'smart.sum.name.not_contains': 'الاسم لا يحتوي على "{value}"',
  'smart.and': 'و',
  'smart.preview_incomplete': 'أكمل كل القواعد لترى ما يطابقها.',
  'smart.preview_count': 'العناصر المطابقة الآن: {n}',
  'smart.preview_none': 'لا شيء في مكتبتك يطابق القواعد بعد.',
  'smart.showing_first': 'يظهر أول {n}',
  'smart.create_label': 'قائمة تشغيل ذكية',
  'smart.panel_title': 'قائمة تشغيل ذكية',
  'smart.create_hint': 'تُملأ تلقائيًا حسب وسوم المحتوى وتفاصيله، بدلًا من إضافة العناصر يدويًا.',
  'smart.badge': 'ذكية',
  'smart.badge_tip': 'تختار القواعد العناصر وتحدّثها تلقائيًا',
  'smart.by_rules': 'حسب القواعد',
  'smart.edit_rules': 'تعديل القواعد',

  // ---- grouprules ----
  'grouprules.button_edit': 'تعديل القواعد',

  // ---- smart ----
  'smart.panel_hint': 'بعد النشر تتحدّث هذه القائمة بنفسها عند إضافة محتوى أو وسمه أو انتهاء صلاحيته أو حذفه. تسري تغييرات القواعد عند النشر. في مساحات العمل التي تتطلب الموافقة، ينتظر المحتوى الجديد المطابق إصدارًا موافقًا عليه، أما المحتوى الذي لم يعد مطابقًا فيختفي من الشاشات فورًا. التغيير اليومي لقائمة "في مثل هذا اليوم" يظهر دون انتظار، والمحتوى الذي يدخل في نطاق قواعدها بعد آخر مراجعة ينتظر الإصدار الموافق عليه التالي.',
  'smart.limited_warning': 'لا يمكن للمحررين المقيّدين إضافة محتوى قد تلتقطه هذه القائمة أو إزالته. أضف إليها قاعدة مجلد ("المجلد") ليتمكنوا من العمل في مجلداتهم.',
  'smart.empty': 'لا شيء يطابق هذه القواعد بعد.',
  'smart.empty_hint': 'أضف وسومًا إلى محتوى في المكتبة، أو غيّر القواعد.',
  'smart.toast.saved': 'تم حفظ القواعد. انشر القائمة لتظهر على الشاشات.',
  'smart.op.on_this_day': 'التُقط في مثل هذا اليوم من سنوات سابقة',
  'smart.sum.date.on_this_day': 'التُقط في مثل هذا اليوم من سنوات سابقة',
  'smart.op.uploaded_on_this_day': 'رُفع في مثل هذا اليوم من سنوات سابقة',
  'smart.sum.date.uploaded_on_this_day': 'رُفع في مثل هذا اليوم من سنوات سابقة',
  'smart.date_hint.on_this_day': 'للصور والفيديوهات فقط. يُستخدم تاريخ الالتقاط (EXIF) إن وُجد في الملف، وإلا فتاريخ الرفع.',
  'smart.date_hint.uploaded_on_this_day': 'للصور والفيديوهات فقط. يُستخدم تاريخ رفع كل ملف أو مزامنته.',
  'smart.otd.timezone': 'يتغير اليوم عند منتصف الليل في',
  'smart.otd.timezone_auto': 'تلقائي (المنطقة الزمنية للشاشات)',
  'smart.otd.fallback': 'عندما لا يوجد ما يطابق اليوم',
  'smart.otd.fallback_none': 'عدم عرض شيء (تنتقل القائمة الأم إلى ما بعدها)',
  'smart.otd.fallback_others': 'عرض ما يطابق القواعد الأخرى بأي تاريخ',
  'smart.otd.fallback_folder': 'عرض مجلد',
  'smart.otd.fallback_others_needs_rule': 'أضف قاعدة أخرى أولًا: يحتاج هذا الخيار إلى قاعدة واحدة على الأقل غير قاعدة التاريخ.',
  'smart.otd.evaluated': 'يظهر {date} بتوقيت {zone}.',
  'smart.otd.zone_rule': 'المنطقة الزمنية المحددة في هذه القواعد.',
  'smart.otd.zone_screens': 'المنطقة الزمنية للشاشات التي تعرض هذه القائمة.',
  'smart.otd.zone_server': 'لا تعرض أي شاشة هذه القائمة بعد، لذا تُستخدم المنطقة الزمنية للخادم.',
  'smart.otd.zone_mixed': 'شاشات هذه القائمة موزعة على عدة مناطق زمنية ({n})، ويتبع اليوم {zone} حيث يوجد معظمها. اختر منطقة زمنية، أو استخدم قائمة لكل منطقة.',
  'smart.otd.fallback_used_others': 'لا شيء من هذا اليوم، لذا يُعرض ما يطابق القواعد الأخرى.',
  'smart.otd.fallback_used_folder': 'لا شيء من هذا اليوم، لذا يُعرض المجلد المختار.',
  'smart.otd.memory_taken': 'التُقط عام {year}',
  'smart.otd.memory_uploaded': 'رُفع عام {year}',
  'smart.otd.empty': 'لا شيء من هذا اليوم في السنوات السابقة.',
  'smart.otd.empty_hint': 'تُملأ القائمة من جديد كل يوم عند منتصف الليل. حدد في القواعد ما يُعرض في الأيام الفارغة.',

  // ---- grouprules ----
  'grouprules.intro': 'تضم المجموعة تلقائيًا كل شاشة مطابقة، وتواكب تغيّر الوسوم والأسماء. ويسري عليها كل ما يُعيّن للمجموعة (قائمة التشغيل والجداول والمشغّلات وجدول الطاقة).',
  'grouprules.match_prefix': 'الشاشات التي تطابق',
  'grouprules.op.starts_with': 'يبدأ بـ',
  'grouprules.ph.tag': 'lobby',
  'grouprules.ph.name': 'الردهة',
  'grouprules.ph.platform': 'android, tizen, brightsign…',
  'grouprules.ph.timezone': 'Asia/Riyadh',
  'grouprules.sum.tag.has': 'الوسم ‎#{value}',
  'grouprules.sum.tag.lacks': 'الوسم ليس ‎#{value}',
  'grouprules.sum.name.starts_with': 'الاسم يبدأ بـ "{value}"',
  'grouprules.sum.name.eq': 'الاسم "{value}"',
  'grouprules.sum.platform.eq': 'المنصة {value}',
  'grouprules.sum.platform.neq': 'المنصة ليست {value}',
  'grouprules.sum.timezone.eq': 'المنطقة الزمنية {value}',
  'grouprules.sum.timezone.neq': 'المنطقة الزمنية ليست {value}',
  'grouprules.preview_count_one': 'شاشة واحدة مطابقة',
  'grouprules.preview_count_other': '{n} شاشة مطابقة',
  'grouprules.preview_count_two': 'شاشتان مطابقتان',
  'grouprules.preview_count_few': '{n} شاشات مطابقة',
  'grouprules.preview_none': 'لا توجد شاشات مطابقة بعد.',
  'grouprules.wall_note': 'شاشات جدار الفيديو لا تنضم إلى مجموعة أبدًا، بل ينوب عنها الجدار.',
  'grouprules.turn_off': 'إيقاف القواعد',
  'grouprules.button': 'القواعد',
  'grouprules.button_hint': 'ملء هذه المجموعة تلقائيًا حسب الوسوم والأسماء',
  'grouprules.badge': 'تلقائية: {summary}',
  'grouprules.badge_hint': 'تُملأ هذه المجموعة من قواعدها، ولا يمكن إضافة شاشات إليها أو إزالتها يدويًا.',
  'grouprules.toast_saved': 'تم حفظ القواعد وتحديث المجموعة.',
  'grouprules.toast_off': 'تم إيقاف القواعد. تحتفظ المجموعة بشاشاتها الحالية.',

  // ---- trigger ----
  'trigger.intro': 'اسمح لنظام خارجي، مثل لوحة Crestron أو Extron أو جهاز PLC أو زر، بعرض قائمة تشغيل فوق ما تعرضه الشاشة. يُنفَّذ ذلك على الشاشة نفسها، فيستمر في العمل حتى دون إنترنت.',
  'trigger.empty': 'لا توجد مشغّلات شرطية بعد.',
  'trigger.new': 'مشغّل شرطي جديد',
  'trigger.edit': 'تعديل المشغّل الشرطي',
  'trigger.tokens': 'التشغيل / المسح',
  'trigger.match_token': 'رمز التشغيل',
  'trigger.clear_token': 'رمز المسح',
  'trigger.token_hint': 'النص الذي يرسله النظام الخارجي حرفيًا. أحرف وأرقام وعلامات ترقيم دون مسافات، لأنه يُرسل في سطر واحد.',
  'trigger.target_hint': 'قائمة التشغيل المعروضة. تُنزَّل وسائطها وتُحفظ على كل شاشة معيّنة، فيعمل المشغّل دون اتصال أيضًا.',
  'trigger.target_missing': '(قائمة تشغيل محذوفة)',
  'trigger.mode_once': 'عرض مرة واحدة',

  // ---- corp ----
  'corp.em.mode_once_short': 'عرض مرة واحدة',

  // ---- trigger ----
  'trigger.mode_until_cleared': 'البقاء حتى المسح',
  'trigger.max_duration': 'أقصى مدة (بالثواني)',
  'trigger.max_duration_hint': 'حد أمان للعرض مرة واحدة. القيمة 0 تعني عرض القائمة كاملة. إذا كانت القائمة أطول من الحد، فالأولوية للحد.',
  'trigger.lease': 'المسح تلقائيًا بعد (بالثواني)',
  'trigger.lease_hint': 'اختياري. يُمسح تلقائيًا إذا توقف المرسل عن تكرار الإشارة، ويجدده كل تكرار.',
  'trigger.lease_risk': 'بلا مسح تلقائي: إذا ضاعت رسالة المسح تبقى الشاشة على قائمة المشغّل حتى يمسحه أحد يدويًا.',
  'trigger.lease_risk_banner': 'يبقى مشغّل أو أكثر حتى المسح عبر UDP دون مسح تلقائي. إذا ضاعت رسالة المسح، تبقى تلك الشاشات مغطاة حتى يمسحها أحد يدويًا.',
  'trigger.no_lease': 'بلا مسح تلقائي',
  'trigger.sources': 'يقبل',
  'trigger.sec_identity': 'المشغّل الشرطي',

  // ---- auto ----
  'auto.f.trigger': 'المشغّل الشرطي',

  // ---- trigger ----
  'trigger.sec_match': 'ما يشغّله',
  'trigger.sec_shows': 'ما يعرضه',
  'trigger.sec_behaviour': 'سلوكه',
  'trigger.no_published': 'لا توجد قائمة تشغيل منشورة لعرضها. يعرض المشغّل قائمة سبق أن نزّلتها الشاشات، لذا انشر واحدة أولًا، فالقائمة غير المنشورة لا تعرض شيئًا.',
  'trigger.unpublished_hidden_one': 'قائمة واحدة غير منشورة لا تظهر هنا: لا يعرض المشغّل إلا قائمة سبق أن نزّلتها الشاشات.',
  'trigger.unpublished_hidden_other': '{n} قائمة غير منشورة لا تظهر هنا: لا يعرض المشغّل إلا قائمة سبق أن نزّلتها الشاشات.',
  'trigger.unpublished_hidden_two': 'قائمتان غير منشورتين لا تظهران هنا: لا يعرض المشغّل إلا قائمة سبق أن نزّلتها الشاشات.',
  'trigger.unpublished_hidden_few': '{n} قوائم غير منشورة لا تظهر هنا: لا يعرض المشغّل إلا قائمة سبق أن نزّلتها الشاشات.',
  'trigger.assign_hint': 'تعيين المشغّل لشاشة هو ما يجعلها تنزّل قائمته وتحتفظ بها. المشغّل غير المعيّن لا يعمل أبدًا.',
  'trigger.unassigned': 'غير معيّن',
  'trigger.none_available': 'لا يوجد شيء متاح.',
  'trigger.saved': 'تم حفظ المشغّل الشرطي',
  'trigger.deleted': 'تم حذف المشغّل الشرطي',
  'trigger.confirm_delete': 'هل تريد حذف هذا المشغّل الشرطي؟',

  // ---- auto ----
  'auto.intro': 'اسمح لأنظمة أخرى بتغيير ما تعرضه شاشاتك: لوحة إنذار الحريق أو Alertus أو InformaCast أو Zapier أو Make أو n8n. كل رابط أتمتة عنوان ويب سري، واستدعاؤه يطلق تنبيهًا أو يشغّل مشغّلًا شرطيًا أو يحدّث جدولًا أو ينقل الشاشات إلى قائمة تشغيل.',
  'auto.new': 'رابط أتمتة جديد',
  'auto.empty': 'لا توجد روابط أتمتة بعد.',
  'auto.kind.emergency': 'تنبيه طوارئ',

  // ---- emergency_now ----
  'emergency_now.card_title': 'تنبيه طوارئ',

  // ---- auto ----
  'auto.kind.mass_notification': 'إشعار جماعي (Alertus وInformaCast وCAP)',
  'auto.kind.trigger': 'تشغيل مشغّل شرطي',
  'auto.kind.data': 'تحديث جدول',
  'auto.kind.playlist': 'التبديل إلى قائمة تشغيل',
  'auto.hint.emergency': 'يعرض تنبيه طوارئ على الشاشات كما تفعل خلاصة الطوارئ. إرسال معرّف التنبيه نفسه من جديد لا يغيّر شيئًا، وأمر المسح ينهيه.',
  'auto.hint.mass_notification': 'لأنظمة الإشعار الجماعي. يقبل CAP 1.2 XML أو JSON من Alertus وInformaCast والأنظمة المشابهة. تُطابَق التنبيهات بمعرّف التنبيه لدى المرسل، فيظهر التكرار مرة واحدة، وأمر المسح ينهيه.',
  'auto.hint.trigger': 'يشغّل أحد مشغّلاتك الشرطية على الشاشات المعيّن لها.',
  'auto.hint.data': 'يكتب الصفوف التي يستقبلها في مصدر بيانات من نوع جدول، فتتحدّث الشرائح وقوائم الطعام التي تستخدمه.',
  'auto.hint.playlist': 'ينقل الشاشات إلى قائمة تشغيل لعدد من الدقائق ثم تعود. لا يسري أبدًا على قائمة من المقر الرئيسي، ويبقى تنبيه الطوارئ مقدَّمًا عليه.',
  'auto.ev.device_offline': 'انقطع اتصال شاشة',
  'auto.ev.device_online': 'عاد اتصال شاشة',
  'auto.ev.emergency_raised': 'أُطلق تنبيه طوارئ',
  'auto.ev.emergency_cleared': 'انتهى تنبيه طوارئ',
  'auto.ev.content_approved': 'تمت الموافقة على محتوى',
  'auto.ev.playlist_published': 'نُشرت قائمة تشغيل',
  'auto.expires_after_one': 'ينتهي بعد دقيقة واحدة',
  'auto.expires_after_other': 'ينتهي بعد {n} دقيقة',
  'auto.expires_after_two': 'ينتهي بعد دقيقتين',
  'auto.expires_after_few': 'ينتهي بعد {n} دقائق',
  'auto.for_minutes_one': 'لمدة دقيقة واحدة',
  'auto.for_minutes_other': 'لمدة {n} دقيقة',
  'auto.for_minutes_two': 'لمدة دقيقتين',
  'auto.for_minutes_few': 'لمدة {n} دقائق',
  'auto.overridden_one': 'تم تبديل شاشة واحدة',
  'auto.overridden_other': 'تم تبديل {n} شاشة',
  'auto.overridden_two': 'تم تبديل شاشتين',
  'auto.overridden_few': 'تم تبديل {n} شاشات',
  'auto.op.raise': 'إطلاق تنبيه',
  'auto.op.clear_alert': 'إنهاء التنبيهات',
  'auto.op.auto': 'إطلاق أو إنهاء، حسب حقل',
  'auto.op.fire': 'تشغيل',
  'auto.op.start': 'تبديل الشاشات',
  'auto.op.stop': 'إعادة الشاشات',
  'auto.mode.replace': 'استبدال كل الصفوف',
  'auto.mode.upsert': 'تحديث الصفوف أو إضافتها حسب المفتاح',
  'auto.mode.append': 'إضافة صفوف',
  'auto.signed': 'موقّع',
  'auto.last_called_one': 'آخر استدعاء {when} · استدعاء واحد',
  'auto.last_called_other': 'آخر استدعاء {when} · {n} استدعاء',
  'auto.last_called_two': 'آخر استدعاء {when} · استدعاءان',
  'auto.last_called_few': 'آخر استدعاء {when} · {n} استدعاءات',
  'auto.calls': 'الاستدعاءات',
  'auto.rotate': 'عنوان جديد',
  'auto.url_title': 'عنوان الويب لـ {name}',
  'auto.url_once': 'انسخه الآن، فلن يظهر إلا مرة واحدة: نحتفظ ببصمته لا بالعنوان نفسه. إذا ضاع فاستخدم "عنوان جديد" لإنشاء غيره (ويتوقف القديم عن العمل).',
  'auto.confirm_delete': 'هل تريد حذف {name}؟ ينتهي الآن كل ما يعرضه على الشاشات، ويتوقف عنوانه عن العمل.',
  'auto.deleted': 'تم حذف رابط الأتمتة',
  'auto.confirm_rotate': 'هل تريد إنشاء عنوان جديد؟ يتوقف الحالي عن العمل فورًا.',
  'auto.confirm_test': 'يشغّل الاختبار الرابط فعليًا: سيظهر على الشاشات حتى تنهيه أو ينتهي تلقائيًا. هل تريد المتابعة؟',
  'auto.tested': 'تم إرسال الاختبار',
  'auto.end_now': 'إنهاء الآن',

  // ---- emergency_now ----
  'emergency_now.end': 'إنهاء الآن',

  // ---- admin ----
  'admin.promo.end_now': 'إنهاء الآن',

  // ---- corp ----
  'corp.em.end': 'إنهاء الآن',

  // ---- auto ----
  'auto.confirm_end': 'هل تريد إنهاء ما يعرضه {name} على الشاشات الآن؟',
  'auto.ended': 'تم الإنهاء',

  // ---- admin ----
  'admin.promo.status_ended': 'تم الإنهاء',

  // ---- exp ----
  'exp.status.ended': 'تم الإنهاء',

  // ---- auto ----
  'auto.no_calls': 'لا توجد استدعاءات بعد.',
  'auto.test_mark': 'اختبار',
  'auto.col.result': 'النتيجة',
  'auto.col.event': 'الحدث',
  'auto.col.receiver': 'المرسل إليه',
  'auto.col.delivered': 'عمليات الإرسال',
  'auto.delivered': 'وصل {ok} · فشل {failed} · بالانتظار {pending}',
  'auto.confirm_unsub': 'هل تريد إيقاف إرسال هذا الحدث إلى هناك؟',
  'auto.zapier_title': 'Zapier وMake وn8n',
  'auto.zapier_intro': 'يمكن لـ Zapier بدء Zap عندما يحدث شيء هنا (انقطاع اتصال شاشة، أو إطلاق تنبيه، أو نشر قائمة تشغيل)، ويمكن لإجراءاته إطلاق التنبيهات وتبديل القوائم وتشغيل المشغّلات الشرطية وتحديث الجداول.',
  'auto.zapier_base': 'عنوان API الذي تعطيه لـ Zapier:',
  'auto.zapier_token': 'اتصل برمز API من الإعدادات ← رموز API. استخدم "قراءة وكتابة" للأحداث والجداول، و"كامل (يشمل أوامر الأجهزة)" للإجراءات التي تتحكم بالشاشات.',
  'auto.subs_title': 'من يستقبل الأحداث',
  'auto.subs_empty': 'لا أحد مشترك في الأحداث بعد.',
  'auto.scope.tag': 'الشاشات ذات وسم معيّن',
  'auto.f.name_ph': 'مثال: لوحة إنذار الحريق',
  'auto.f.kind': 'ما يفعله',
  'auto.f.template_hint': 'نص، أو حقل من الطلب مثل {{body.title}}.',
  'auto.f.instruction': 'ما المطلوب فعله (اختياري)',
  'auto.f.alert_id': 'معرّف التنبيه',
  'auto.f.alert_id_hint': 'تكرار المعرّف نفسه يعني تنبيهًا واحدًا، وأمر المسح بهذا المعرّف ينهيه.',
  'auto.f.clear_field': 'الإنهاء عندما تكون قيمة هذا الحقل cleared أو ended أو cancelled',
  'auto.f.clear_field_hint': 'يُستخدم مع "إطلاق أو إنهاء، حسب حقل".',
  'auto.f.severity': 'الخطورة',
  'auto.f.default_severity': 'الخطورة إذا لم يحددها المرسل',
  'auto.f.expires': 'الإنهاء تلقائيًا بعد (بالدقائق)',
  'auto.mn_explain': 'وجّه نظام الإشعار الجماعي إلى عنوان هذا الرابط. تُعرف الحقول تلقائيًا لأنظمة CAP وAlertus وInformaCast، وحدد الربط أدناه إذا كان المرسل يستخدم أسماء أخرى.',
  'auto.mapping': 'ربط الحقول (اختياري)',
  'auto.mapping_hint': 'اتركه فارغًا لاكتشاف الحقول تلقائيًا.',
  'auto.f.map_id': 'حقل معرّف التنبيه',
  'auto.f.map_headline': 'حقل العنوان',
  'auto.f.map_message': 'حقل الرسالة',
  'auto.f.map_clear': 'حقل الإنهاء / الحالة',
  'auto.trigger_note': 'يمكن تشغيل المشغّل الشرطي عبر الإنترنت على شاشات Raspberry Pi وWindows وMac، وعلى الشاشات التي تستخدم مشغّل الويب (متصفح أو BrightSign أو webOS أو Vega أو iPad). تستمر شاشات Android في استقباله من شبكتها، أما شاشات Tizen وRoku فلا يمكن تشغيله عليها من رابط أتمتة.',
  'auto.f.table': 'الجدول',
  'auto.f.mode': 'طريقة كتابة الصفوف',
  'auto.f.key_column': 'العمود المفتاحي',
  'auto.f.key_hint': 'لخيار "تحديث الصفوف أو إضافتها حسب المفتاح": العمود الذي يميّز الصف.',
  'auto.f.rows_hint': 'موضع الصفوف في الطلب، مثل {{body.items}}. تُطابَق قائمة الكائنات مع الأعمدة بالاسم.',
  'auto.f.minutes': 'عدد الدقائق',
  'auto.f.minutes_field': 'أو أخذ عدد الدقائق من حقل (اختياري)',
  'auto.f.allow_get': 'قبول طلبات GET أيضًا (معاملات الرابط)',
  'auto.f.allow_get_hint': 'متوقف افتراضيًا. معاينات الروابط في تطبيقات المحادثة وبرامج فحص البريد تفتح أي عنوان تراه بطلب GET، ما يستدعي الرابط. لا تفعّله إلا لمرسل لا يستطيع استخدام POST.',
  'auto.signing': 'توقيع الطلبات (اختياري)',
  'auto.signing_hint': 'إذا كان المرسل يوقّع طلباته بسر مشترك (HMAC-SHA256)، فأدخله هنا لتُرفض الطلبات غير الموقّعة.',
  'auto.signing_set': 'يوجد سر محفوظ، اتركه فارغًا للإبقاء عليه',
  'auto.signing_none': 'لا يوجد سر',
  'auto.signing_remove': 'إزالة سر التوقيع',
  'auto.test_shown_one': 'ظهر تنبيه الاختبار على شاشة واحدة',
  'auto.test_shown_other': 'ظهر تنبيه الاختبار على {n} شاشة',
  'auto.test_shown_two': 'ظهر تنبيه الاختبار على شاشتين',
  'auto.test_shown_few': 'ظهر تنبيه الاختبار على {n} شاشات',
  'auto.test_cleared_one': 'انتهى على شاشة واحدة',
  'auto.test_cleared_other': 'انتهى على {n} شاشة',
  'auto.test_cleared_two': 'انتهى على شاشتين',
  'auto.test_cleared_few': 'انتهى على {n} شاشات',
  'auto.test_no_change': 'لا تغيير: كان ذلك التنبيه ظاهرًا أو منتهيًا بالفعل.',
  'auto.test_headline': 'تنبيه تجريبي',
  'auto.test_message': 'هذا اختبار لتنبيه الطوارئ. لا يلزم اتخاذ أي إجراء.',

  // ---- emergency_now ----
  'emergency_now.title': 'إطلاق تنبيه طوارئ',
  'emergency_now.button': 'إطلاق تنبيه طوارئ',
  'emergency_now.intro': 'يعرض تنبيهًا بملء الشاشة على كل شاشات مساحة العمل هذه دفعة واحدة، فوق كل ما يُعرض، حتى تنهيه (أو بعد ساعة).',
  'emergency_now.headline_ph': 'أخلوا المبنى',
  'emergency_now.message_ph': 'اخرجوا من أقرب مخرج وتجمعوا في موقف السيارات.',
  'emergency_now.where': 'يصل إلى كل شاشات مساحة العمل هذه. أنهِه من صفحة الشاشات أو من هنا.',
  'emergency_now.org_scope': 'كل مساحات العمل في المؤسسة ({n})',
  'emergency_now.raised_org_one': 'ظهر تنبيه الطوارئ على شاشة واحدة (مساحات العمل: {workspaces})',
  'emergency_now.raised_org_other': 'ظهر تنبيه الطوارئ على {n} شاشة (مساحات العمل: {workspaces})',
  'emergency_now.raised_org_two': 'ظهر تنبيه الطوارئ على شاشتين (مساحات العمل: {workspaces})',
  'emergency_now.raised_org_few': 'ظهر تنبيه الطوارئ على {n} شاشات (مساحات العمل: {workspaces})',
  'emergency_now.org_skipped': 'لم يُطلق في: {names}.',
  'emergency_now.confirm_end_org': 'هل تريد إنهاء كل تنبيهات الطوارئ في كل مساحات عمل المؤسسة؟ تعود الشاشات إلى ما كانت تعرضه.',
  'emergency_now.end_org': 'الإنهاء في كل مكان',
  'emergency_now.end_org_n': 'الإنهاء في كل مساحات العمل ({n})',
  'emergency_now.raise': 'العرض على كل الشاشات الآن',
  'emergency_now.empty': 'اكتب عنوانًا أو رسالة أولًا.',
  'emergency_now.raised_one': 'ظهر تنبيه الطوارئ على شاشة واحدة',
  'emergency_now.raised_other': 'ظهر تنبيه الطوارئ على {n} شاشة',
  'emergency_now.raised_two': 'ظهر تنبيه الطوارئ على شاشتين',
  'emergency_now.raised_few': 'ظهر تنبيه الطوارئ على {n} شاشات',
  'emergency_now.live_one': 'تنبيه طوارئ ظاهر الآن على شاشة واحدة',
  'emergency_now.live_other': 'تنبيه طوارئ ظاهر الآن على {n} شاشة',
  'emergency_now.live_two': 'تنبيه طوارئ ظاهر الآن على شاشتين',
  'emergency_now.live_few': 'تنبيه طوارئ ظاهر الآن على {n} شاشات',
  'emergency_now.confirm_end': 'هل تريد إنهاء كل تنبيهات الطوارئ الظاهرة على الشاشات الآن؟ تعود الشاشات إلى ما كانت تعرضه.',
  'emergency_now.ended': 'انتهى تنبيه الطوارئ، وعادت الشاشات إلى وضعها الطبيعي.',
  'emergency_now.card_desc': 'أمر عاجل؟ اعرض رسالة على كل الشاشات دفعة واحدة. تنبيهات انقطاع الاتصال أدناه أمر مختلف: تخبرك عندما تتوقف شاشة عن العمل.',
  'emergency_now.none_live': 'لا يوجد تنبيه طوارئ على الشاشات.',
  'emergency_now.admin_only': 'لا يطلق تنبيه الطوارئ إلا مسؤول مساحة العمل.',
  'emergency_now.cap_live_one': 'تنبيه من خلاصة الطوارئ ظاهر على شاشة واحدة',
  'emergency_now.cap_live_other': 'تنبيه من خلاصة الطوارئ ظاهر على {n} شاشة',
  'emergency_now.cap_live_two': 'تنبيه من خلاصة الطوارئ ظاهر على شاشتين',
  'emergency_now.cap_live_few': 'تنبيه من خلاصة الطوارئ ظاهر على {n} شاشات',
  'emergency_now.cap_open': 'خلاصات الطوارئ',

  // ---- social ----
  'social.intro': 'اجمع منشورات من Instagram وFacebook وYouTube وX وBluesky وMastodon، وراجعها إن أردت، واعرضها في أداة جدار التواصل الاجتماعي. لا تحصل الشاشات على المنشورات والصور إلا من هذا الخادم.',
  'social.new_feed': 'خلاصة جديدة',
  'social.edit_feed': 'تعديل الخلاصة',
  'social.no_feeds': 'لا توجد خلاصات تواصل اجتماعي بعد. أنشئ واحدة، ثم أضف أداة جدار التواصل الاجتماعي لعرضها.',
  'social.posts': 'المنشورات',
  'social.refresh': 'الجلب الآن',
  'social.refreshed': 'تم الجلب، الجديد {n}',
  'social.refresh_errors': 'تم الجلب، الجديد {n}، لكن فشلت بعض المصادر: {errors}',
  'social.confirm_delete_feed': 'هل تريد حذف هذه الخلاصة ومنشوراتها المحفوظة؟',
  'social.off': 'متوقفة مؤقتًا',
  'social.mode_auto': 'عرض المنشورات الجديدة تلقائيًا',
  'social.mode_approve': 'الموافقة على كل منشور أولًا',
  'social.n_shown_one': 'منشور واحد معروض',
  'social.n_shown_other': '{n} منشور معروض',
  'social.n_shown_two': 'منشوران معروضان',
  'social.n_shown_few': '{n} منشورات معروضة',
  'social.n_shown_many': '{n} منشورًا معروضًا',
  'social.n_pending_one': 'واحد بانتظار الموافقة',
  'social.n_pending_other': 'بانتظار الموافقة: {n}',
  'social.n_hidden_one': 'واحد مخفي',
  'social.n_hidden_other': 'المخفي: {n}',
  'social.fetched': 'آخر جلب {time}',
  'social.tab_approved': 'المعروضة',
  'social.queue_empty': 'لا يوجد شيء هنا.',
  'social.unhide': 'إظهار من جديد',
  'social.blocked_text': '(أخفته قائمة الحظر، ولم يُحفظ نصه)',
  'social.open_post': 'فتح',
  'social.refetch_note': 'سيعود عند الجلب التالي.',
  'social.f_name_ph': 'جدار الردهة',
  'social.f_sources': 'المصادر',

  // ---- mixer ----
  'mixer.sources': 'المصادر',

  // ---- social ----
  'social.add_source': 'إضافة مصدر',
  'social.f_moderation': 'المنشورات الجديدة',
  'social.f_max_posts': 'عدد المنشورات المعروضة (50 كحد أقصى)',
  'social.f_max_age': 'إخفاء المنشورات الأقدم من (بالأيام، 0 = أبدًا)',
  'social.f_refresh': 'البحث عن منشورات جديدة كل (بالدقائق)',
  'social.f_blocklist': 'إخفاء المنشورات التي تحتوي على هذه الكلمات',
  'social.f_blocklist_ph': 'تفصل بينها فواصل',
  'social.f_require_media': 'عرض المنشورات ذات الصور فقط',
  'social.f_enabled': 'إبقاء هذه الخلاصة محدّثة',
  'social.src_own': 'منشورات الحساب',
  'social.src_hashtag': 'وسم (هاشتاغ)',
  'social.src_page': 'منشورات الصفحة',
  'social.src_channel': 'القناة',

  // ---- platform ----
  'platform.funnel.col.channel': 'القناة',

  // ---- social ----
  'social.own_posts_hint': 'منشورات الحساب الذي يتبع له هذا الربط.',
  'social.no_connection': 'بلا ربط',
  'social.needs_connection': 'تحتاج هذه الشبكة إلى ربط يضيفه مسؤول المؤسسة من الإعدادات ← حسابات التواصل الاجتماعي.',
  'social.kind_facebook': 'صفحة Facebook',
  'social.kind_x': 'X (Twitter)',
  'social.kind_bluesky': 'Bluesky',
  'social.kind_mastodon': 'Mastodon',
  'social.conn_title': 'حسابات التواصل الاجتماعي',
  'social.conn_blurb': 'وصول مؤسستك الخاص إلى Instagram وFacebook وYouTube وX لجدران التواصل الاجتماعي. لا يحتاج Bluesky وMastodon إلى ربط. تُحفظ الرموز مشفّرة ولا تظهر مرة أخرى.',
  'social.conn_add': 'إضافة ربط',

  // ---- bi ----
  'bi.add': 'إضافة ربط',

  // ---- social ----
  'social.conn_none': 'لا توجد حسابات مربوطة بعد.',
  'social.conn_create': 'إضافة الربط',

  // ---- bi ----
  'bi.create': 'إضافة الربط',

  // ---- social ----
  'social.conn_confirm_delete': 'هل تريد إزالة هذا الربط؟',

  // ---- bi ----
  'bi.confirm_delete': 'هل تريد إزالة هذا الربط؟',

  // ---- social ----
  'social.f_ig_api': 'واجهة Instagram API',
  'social.ig_api_instagram': 'Instagram Login (منشورات الحساب)',
  'social.ig_api_facebook': 'Facebook Login (منشورات الحساب والوسوم)',
  'social.f_ig_user_id': 'معرّف حساب Instagram',
  'social.f_access_token': 'رمز وصول طويل الأجل',

  // ---- home_assistant ----
  'home_assistant.token': 'رمز وصول طويل الأجل',

  // ---- social ----
  'social.f_page_id': 'معرّف الصفحة',
  'social.f_page_token': 'رمز وصول الصفحة',
  'social.hint_instagram': 'حساب احترافي (أعمال أو منشئ محتوى) عبر تطبيق Meta الخاص بك. تُجدَّد رموز Instagram Login تلقائيًا قبل انتهائها.',
  'social.hint_facebook': 'رمز وصول صفحة لتطبيق Meta الخاص بك (رمز مستخدم النظام لا تنتهي صلاحيته).',
  'social.hint_youtube': 'مفتاح YouTube Data API v3 من Google Cloud. اقصر استخدامه على هذه الواجهة.',
  'social.hint_x': 'رمز Bearer الخاص بك لواجهة X API. تفرض X رسومًا على الوصول إلى الواجهة، فراجع حدود القراءة في خطتك.',
  'social.secret_kept': 'محفوظ، اتركه فارغًا للإبقاء عليه',
  'social.testing': 'جارٍ الاختبار…',

  // ---- ai_settings ----
  'ai_settings.testing': 'جارٍ الاختبار…',

  // ---- bi ----
  'bi.testing': 'جارٍ الاختبار…',

  // ---- social ----
  'social.token_expires': 'يُجدَّد الرمز تلقائيًا، والحالي صالح حتى {date}',
  'social.w_feed': 'خلاصة التواصل الاجتماعي',
  'social.w_no_feeds': 'لا توجد خلاصات تواصل اجتماعي في مساحة العمل هذه بعد. أنشئ واحدة أولًا:',
  'social.layout_carousel': 'منشور واحد كل مرة',
  'social.layout_grid': 'شبكة',

  // ---- energy ----
  'energy.col.grid': 'شبكة',

  // ---- social ----
  'social.w_interval': 'الثواني لكل منشور أو صفحة',
  'social.w_columns': 'أعمدة الشبكة (0 = تلقائي)',
  'social.w_title_ph': 'اختياري، مثل ‎#YourEvent',
  'social.w_show_author': 'إظهار الكاتب',
  'social.w_show_play': 'وضع أيقونة تشغيل على الفيديوهات (يعرض الجدار صورة الفيديو ولا يشغّله)',
  'social.w_show_text': 'إظهار نص المنشور (عند الإيقاف: الصور فقط، مع تخطي المنشورات بلا صورة)',
  'social.w_show_time': 'إظهار وقت النشر',
  'social.w_hint': 'يبحث الجدار عن منشورات جديدة كل دقيقتين، ويواصل عرض آخر ما لديه إذا انقطعت الشبكة.',
  'social.max_sources': 'الحد الأقصى للمصادر في الخلاصة {n}.',

  // ---- news ----
  'news.picker.address': 'عنوان الموقع أو الخلاصة',
  'news.picker.find': 'البحث عن الخلاصات',
  'news.picker.hint': 'الصق عنوان موقع أخبار (مثل www.example.com) أو عنوان خلاصة، وسنبحث عن خلاصات الموقع.',
  'news.picker.finding': 'جارٍ فحص الموقع...',
  'news.picker.found_one': 'تم العثور على خلاصة واحدة:',
  'news.picker.found_other': 'تم العثور على {n} خلاصة. اختر واحدة:',
  'news.picker.found_two': 'تم العثور على خلاصتين. اختر واحدة:',
  'news.picker.found_few': 'تم العثور على {n} خلاصات. اختر واحدة:',
  'news.picker.found_label': 'خلاصات هذا الموقع',
  'news.picker.no_feed': 'لا توجد خلاصة لهذا الموقع. أنشئ واحدة من الصفحة',
  'news.picker.build_desc': 'نقرأ العناوين والروابط والصور من الصفحة (لا المقالات نفسها أبدًا) ونُبقيها محدّثة.',
  'news.picker.build': 'إنشاء عناوين من هذه الصفحة',
  'news.picker.source_jsonld': 'من قائمة المقالات في الصفحة',
  'news.picker.source_sitemap': 'من خريطة أخبار الموقع',
  'news.picker.source_links': 'من روابط العناوين في الصفحة',
  'news.picker.previewing': 'جارٍ تحميل العناوين...',
  'news.picker.preview_title': 'آخر العناوين',
  'news.picker.preview_empty': 'لا توجد عناوين الآن.',
  'news.err.bad_url': 'أدخل عنوان ويب مثل www.example.com.',
  'news.err.private': 'هذا العنوان على شبكة خاصة. يمكن لمسؤول السماح به (OUTBOUND_ALLOW_HOSTS).',
  'news.err.blocked': 'هذا العنوان غير مسموح به.',
  'news.err.timeout': 'لم يستجب الموقع في الوقت المحدد. حاول بعد لحظات.',
  'news.err.too_large': 'أرسل الموقع بيانات أكثر مما يقرؤه قارئ الخلاصات.',
  'news.err.status': 'رفض الموقع الطلب. تحقق من العنوان.',
  'news.err.not_feed': 'هذا عنوان صفحة ويب وليس خلاصة. اضغط على "البحث عن الخلاصات".',
  'news.err.robots': 'يطلب هذا الموقع من القارئات الآلية عدم قراءة تلك الصفحة، فلا يمكننا إنشاء عناوين منها.',
  'news.err.no_items': 'لم يُعثر على عناوين في تلك الصفحة.',
  'news.err.rate': 'طلبات كثيرة على هذا الموقع الآن. حاول بعد دقيقة.',
  'news.err.network': 'تعذّر الوصول إلى ذلك الموقع.',
  'news.layout.ticker': 'شريط متحرك',
  'news.own.title': 'رسائلك الخاصة',
  'news.own.hint': 'تظهر قبل العناوين، أو وحدها إذا لم تُختر خلاصة. يمكن أن تنتهي كل رسالة تلقائيًا.',
  'news.own.placeholder': 'مثال: المصعد خارج الخدمة',
  'news.own.until': 'العرض حتى',
  'news.own.add': 'إضافة رسالة',
  'news.own.remove': 'إزالة الرسالة',
  'news.own.expired': 'منتهية، ولا تظهر',
  'news.layout.headlines': 'عناوين مع صور',
  'news.field.interval': 'الثواني لكل عنوان',
  'news.field.show_images': 'إظهار الصور',
  'news.simple.task': 'عرض عناوين الأخبار',
  'news.simple.task_desc': 'عناوين من موقع أخبار، محدّثة دائمًا',
  'news.simple.source_title': 'أي أخبار؟',
  'news.simple.source_lead': 'الصق عنوان موقع أخبار أو مدونة، ثم اضغط على "البحث عن الخلاصات".',
  'news.simple.look_title': 'كيف تريد أن تبدو؟',
  'news.simple.headlines_desc': 'خبر واحد كل مرة مع صورته. الأنسب لشاشة كاملة.',
  'news.simple.ticker_desc': 'عناوين تتحرك في سطر واحد.',
  'news.simple.where_title': 'أي شاشات؟',
  'news.simple.how_add_desc': 'تتناوب العناوين مع ما تعرضه الشاشة حاليًا.',
  'news.simple.how_replace_desc': 'لا تعرض الشاشة سوى العناوين.',
  'news.simple.no_screens': 'لا توجد لديك شاشات بعد. سنحفظ العناوين لتعرضها لاحقًا.',
  'news.simple.widget_name': 'الأخبار: {name}',
  'news.simple.err_save': 'تعذّر حفظ العناوين.',
  'news.simple.err_assign': 'حُفظت العناوين، لكن تعذّر وضعها على شاشة: {reason}',
  'news.simple.done_live_one': 'العناوين معروضة على شاشة واحدة.',
  'news.simple.done_live_other': 'العناوين معروضة على {n} شاشة.',
  'news.simple.done_live_two': 'العناوين معروضة على شاشتين.',
  'news.simple.done_live_few': 'العناوين معروضة على {n} شاشات.',
  'news.simple.done_saved': 'تم حفظ العناوين. ضعها على شاشة في أي وقت.',
  'news.simple.edit_later': 'لتغيير الخلاصة أو المظهر لاحقًا، افتح الأدوات في العرض المتقدم.',

  // ---- capf ----
  'capf.intro': 'اعرض تنبيهات الطوارئ العامة (الطقس، الدفاع المدني) على شاشاتك تلقائيًا. ما دام التنبيه يطابق خلاصة، تعرضه كل شاشة يشملها بدلًا من قائمة تشغيلها، ثم تعود عند انتهائه.',
  'capf.new': 'إضافة خلاصة طوارئ',
  'capf.empty': 'لا توجد خلاصات طوارئ بعد.',
  'capf.live_count_one': 'تنبيه واحد على الشاشات الآن',
  'capf.live_count_other': '{n} تنبيه على الشاشات الآن',
  'capf.live_count_two': 'تنبيهان على الشاشات الآن',
  'capf.live_count_few': '{n} تنبيهات على الشاشات الآن',
  'capf.live_count_many': '{n} تنبيهًا على الشاشات الآن',
  'capf.summary': '{sev} فما فوق · {scope} (الشاشات {n})',
  'capf.shows_card': 'تعرض بطاقة التنبيه',
  'capf.shows_playlist': 'تعرض "{name}"',
  'capf.checked': 'آخر فحص {when}',
  'capf.off_not_checked': 'متوقفة: لا تُفحص. فعّلها لمتابعة هذه الخلاصة من جديد.',
  'capf.ago_s': 'قبل {n} ث',
  'capf.checked_ok_one': 'تم الفحص: تنبيه واحد في الخلاصة',
  'capf.checked_ok_other': 'تم الفحص: {n} تنبيه في الخلاصة',
  'capf.checked_ok_two': 'تم الفحص: تنبيهان في الخلاصة',
  'capf.checked_ok_few': 'تم الفحص: {n} تنبيهات في الخلاصة',
  'capf.checked_ok_many': 'تم الفحص: {n} تنبيهًا في الخلاصة',
  'capf.recent': 'التنبيهات الأخيرة',
  'capf.no_alerts_yet': 'لم تحمل هذه الخلاصة أي تنبيهات بعد.',
  'capf.col.alert': 'التنبيه',
  'capf.col.area': 'المنطقة',
  'capf.col.until': 'حتى',
  'capf.col.state': 'الحالة',

  // ---- os_risk ----
  'os_risk.col.state': 'الحالة',

  // ---- enroll ----
  'enroll.col_state': 'الحالة',

  // ---- corp ----
  'corp.slots.col_state': 'الحالة',

  // ---- trust ----
  'trust.tel.state': 'الحالة',

  // ---- capf ----
  'capf.state.on_screens': 'على الشاشات',
  'capf.state.ended': 'أُلغي أو استُبدل',
  'capf.state.gone': 'لم يعد في الخلاصة',
  'capf.state.filtered': 'لا يظهر (التصفية أو الوقت)',
  'capf.confirm_delete': 'هل تريد حذف خلاصة الطوارئ "{name}"؟ تتوقف الشاشات عن عرض تنبيهاتها.',
  'capf.deleted': 'تم حذف خلاصة الطوارئ',
  'capf.saved': 'تم حفظ خلاصة الطوارئ',
  'capf.scope_none': 'بلا شاشات',

  // ---- noc ----
  'noc.no_screens': 'بلا شاشات',

  // ---- capf ----
  'capf.scope_all_hint': 'كل شاشات مساحة العمل ({n} الآن)، ومنها ما يُضاف لاحقًا.',
  'capf.scope_empty': 'لا يوجد ما تختار منه بعد.',
  'capf.name_required': 'أعطِ الخلاصة اسمًا.',
  'capf.f.name_ph': 'تحذيرات الطقس، Wisconsin',
  'capf.src.nws_state': 'هيئة الأرصاد الأمريكية، حسب الولاية',
  'capf.src.nws_zone': 'هيئة الأرصاد الأمريكية، حسب رمز المنطقة أو المقاطعة',
  'capf.src.meteoalarm': 'أوروبا، MeteoAlarm، حسب البلد',
  'capf.src.custom': 'خلاصة CAP أخرى (عنوان)',
  'capf.f.min_severity': 'عرض التنبيهات التي خطورتها',
  'capf.sev_at_least.Extreme': 'قصوى فقط',
  'capf.sev_at_least.Severe': 'شديدة أو أعلى',
  'capf.sev_at_least.Moderate': 'متوسطة أو أعلى',
  'capf.sev_at_least.Minor': 'طفيفة أو أعلى',
  'capf.sev_at_least.Unknown': 'أي خطورة، ومنها غير المصنّفة',
  'capf.sev.Extreme': 'قصوى',
  'capf.sev.Severe': 'شديدة',
  'capf.sev.Moderate': 'متوسطة',
  'capf.sev.Minor': 'طفيفة',
  'capf.sev.Unknown': 'غير معروفة',

  // ---- platform ----
  'platform.funnel.journey.unknown': 'غير معروفة',

  // ---- sv ----
  'sv.state.unknown': 'غير معروفة',

  // ---- capf ----
  'capf.f.poll': 'فحص الخلاصة',
  'capf.every_min_one': 'كل دقيقة',
  'capf.every_min_other': 'كل {n} دقيقة',
  'capf.every_min_two': 'كل دقيقتين',
  'capf.every_min_few': 'كل {n} دقائق',
  'capf.f.events': 'أنواع التنبيهات هذه فقط (اختياري)',
  'capf.f.events_ph': 'Tornado Warning, Flash Flood Warning',
  'capf.f.events_hint': 'تفصل بينها فواصل، وبالأسماء كما ترد في الخلاصة حرفيًا. اتركه فارغًا لكل الأنواع.',
  'capf.f.area': 'هذه المناطق فقط (اختياري)',
  'capf.f.area_ph': 'Waukesha, WIC133',
  'capf.f.area_hint': 'أسماء أماكن أو رموز مناطق (UGC أو SAME أو NUTS) تفصل بينها فواصل. يطابق التنبيه إذا ذكرت منطقته أيًا منها.',
  'capf.f.scope': 'العرض على',
  'capf.f.show': 'ما تعرضه الشاشات',
  'capf.f.show_card': 'بطاقة التنبيه (العنوان، والمنطقة، وما يجب فعله، وموعد الانتهاء)',
  'capf.f.show_pl': 'قائمة التشغيل "{name}"',
  'capf.test': 'اختبار الخلاصة',
  'capf.testing': 'جارٍ جلب الخلاصة…',
  'capf.test_result': 'التنبيهات في الخلاصة {total}. ما كان سيظهر على الشاشات الآن: {n}.',
  'capf.would_show': 'سيظهر',
  'capf.not_live': 'غير ساري الآن',
  'capf.filtered_out': 'مستبعد بالتصفية',
  'capf.and_more': '…و{n} غيرها',

  // ---- power ----
  'power.group_conflict': 'هذه الشاشة في عدة مجموعات ({n}) تحدد كل منها جدول طاقة، ويُستخدم الأول فقط. أزل الشاشة من إحداها، أو أعطها جدولًا خاصًا.',
  'power.group_conflict_winner': 'المستخدم',

  // ---- servers ----
  'servers.wg.in_use': 'المستخدم',

  // ---- power ----
  'power.group_button': 'إطفاء الشاشة',

  // ---- forecast ----
  'forecast.seg.off': 'الشاشة مطفأة',

  // ---- power ----
  'power.group_unsupported_members': 'لا تستطيع {n} من {total} من شاشات هذه المجموعة إطفاء نفسها، وستتجاهل هذا الجدول.',
  'power.group_overridden_members': 'الشاشات التي لها جدول خاص مقدَّم على هذا: {n}.',
  'power.section_title': 'جدول طاقة الشاشة',
  'power.enable': 'تشغيل هذا الجدول',
  'power.explainer': 'يطفئ الشاشة وفق جدول أسبوعي للحفاظ على الإضاءة الخلفية. يبقى المشغّل عاملًا، فيستمر المحتوى والتحديثات والتحكم عن بُعد، ولا يُطفأ الجهاز نفسه.',
  'power.off_from': 'إطفاء الشاشة عند',
  'power.err_no_days': 'الفترة {n} بلا أيام محددة. حدد يومًا واحدًا على الأقل أو أزلها.',
  'power.err_no_time': 'تحتاج الفترة {n} إلى بداية ونهاية (أو حدد "طوال اليوم").',
  'power.on_at': 'إعادة التشغيل عند',
  'power.add_window': 'إضافة فترة',
  'power.remove_window': 'إزالة هذه الفترة',
  'power.remove_schedule': 'إزالة الجدول',
  'power.no_windows': 'لم تُحدد فترات بعد، فتبقى الشاشة تعمل.',
  'power.no_days': 'بلا أيام',
  'power.overnight': '(خلال الليل)',
  'power.crosses_midnight': 'تمتد هذه الفترة إلى ما بعد منتصف الليل حتى الصباح التالي.',
  'power.unsupported': 'بعض الشاشات هنا لا تستطيع إطفاء نفسها، وستتجاهل هذا الجدول. يمكنك حفظه رغم ذلك.',
  'power.pending_device': 'لا يستطيع مشغّل هذه الشاشة إطفاءها وفق جدول بعد. يمكنك تحديد جدول الآن، وسيعمل فور تحديث المشغّل (‏2.1.6 أو أحدث على Android).',
  'power.pending_device_version': 'لا يستطيع مشغّل هذه الشاشة ({version}) إطفاءها وفق جدول بعد. يمكنك تحديد جدول الآن، وسيعمل فور تحديث المشغّل (‏2.1.6 أو أحدث على Android).',
  'power.needs_permission': 'يدعم مشغّل هذه الشاشة ({version}) جداول الطاقة، لكن Android لا يسمح للتطبيق بإطفاء الشاشة إلا بعد منحه الإذن، ولم يُمنح بعد. على الشاشة افتح إعدادات Android ← إمكانية الوصول وفعّل ScreenTinker (RemoteDisplay) (كما ينفع جعل التطبيق مالك الجهاز أو مسؤوله). يمكنك تحديد الجدول الآن، وسيعمل عند اتصال الشاشة التالي بعد منح الإذن.',
  'power.inherited_from_group': 'تتبع هذه الشاشة جدول مجموعتها. الحفظ هنا يستبدله لهذه الشاشة فقط.',
  'power.state.scheduled_off': 'مطفأة حسب الجدول',
  'power.next_off': 'الإطفاء التالي في {time}',
  'power.next_on': 'تعود إلى العمل في {time}',
  'power.preset.weeknights': 'ليالي أيام العمل 22:00–06:00',
  'power.preset.everynight': 'كل ليلة 22:00–06:00',
  'power.preset.weekends': 'عطلة نهاية الأسبوع كاملة',
  'power.save_failed': 'تعذّر حفظ الجدول',

  // ---- energy ----
  'energy.intro': 'تقدير استهلاك شاشاتك للكهرباء وانبعاثات CO2e، وما توفّره جداول الطاقة. هذه تقديرات وليست قراءات عداد.',
  'energy.period': 'الفترة',
  'energy.preset.month': 'هذا الشهر',

  // ---- platform ----
  'platform.traffic.month': 'هذا الشهر',

  // ---- energy ----
  'energy.preset.last_month': 'الشهر الماضي',
  'energy.preset.year': 'هذا العام',
  'energy.preset.last_year': 'العام الماضي',
  'energy.preset.custom': 'تواريخ محددة',
  'energy.export_daily': 'CSV يومي',
  'energy.export_appendix': 'ملحق ESG',
  'energy.export_org': 'تصدير CSV للمؤسسة',
  'energy.copied_note': 'مساحة العمل هذه مشارَكة من خادم آخر، وسجل طاقتها محفوظ هناك. افتح التقرير على ذلك الخادم.',
  'energy.empty': 'لم يُسجَّل وقت تشغيل لهذه الفترة بعد. تُقاس الشاشات مرة كل دقيقة أثناء عمل هذا الخادم، فتظهر الأرقام خلال ساعة.',
  'energy.unit.kwh': '{n} كيلوواط ساعة',
  'energy.unit.kg': '{n} كجم CO2e',
  'energy.unit.t': '{n} طن CO2e',
  'energy.tile.kwh': 'الكهرباء المستهلكة',
  'energy.tile.co2': 'الانبعاثات',
  'energy.tile.saved': 'ما وفّرته جداول الطاقة',
  'energy.tile.on_hours': 'ساعات الإضاءة {n}',
  'energy.vs_previous': '{pct}% مقارنة بالفترة السابقة',
  'energy.caveat': 'تقديري. استُنتج {inferred}% من وقت التشغيل من اتصال المشغّل (دون إشارة من الشاشة)، ولم تُحسب ساعات انقطاع المشغّل ({offline}).',
  'energy.caveat_watts_one': 'شاشة واحدة تستخدم قدرة تقديرية: أدخل قيمتها الفعلية أدناه لتقرير أدق.',
  'energy.caveat_watts_other': '{n} شاشة تستخدم قدرة تقديرية: أدخل القيم الفعلية أدناه لتقرير أدق.',
  'energy.caveat_watts_two': 'شاشتان تستخدمان قدرة تقديرية: أدخل القيم الفعلية أدناه لتقرير أدق.',
  'energy.caveat_watts_few': '{n} شاشات تستخدم قدرة تقديرية: أدخل القيم الفعلية أدناه لتقرير أدق.',
  'energy.by_day': 'الكهرباء في اليوم',
  'energy.chart_label': 'رسم بياني بالأعمدة لتقدير الكيلوواط ساعة في اليوم، أعلى يوم {max}',
  'energy.chart_max': 'أعلى يوم {v}',
  'energy.saved_short': 'وفّرت {v}',
  'energy.by_group': 'حسب المجموعة',
  'energy.by_group_note': 'الشاشة المنتمية إلى عدة مجموعات تُحسب في كل منها، لذا لا يساوي مجموع هذه الصفوف الإجمالي.',
  'energy.by_screen': 'حسب الشاشة',

  // ---- audience ----
  'audience.by_screen': 'حسب الشاشة',

  // ---- energy ----
  'energy.removed_screen': '(شاشة محذوفة)',
  'energy.col.kwh': 'كيلوواط ساعة',
  'energy.col.co2': 'كجم CO2e',
  'energy.col.saved': 'الكيلوواط ساعة الموفّر',
  'energy.col.on_hours': 'ساعات الإضاءة',
  'energy.col.sched_off': 'ساعات الإطفاء (الجدول)',
  'energy.col.watts': 'الواط',
  'energy.col.source': 'مصدر قيمة الواط',
  'energy.col.override': 'قيمك',
  'energy.src.override': 'مُدخلة',
  'energy.src.datasheet': 'مواصفات الشركة',
  'energy.src.size': 'تقدير حسب الحجم',
  'energy.src.workspace_default': 'افتراضي مساحة العمل',
  'energy.src.default': 'تخمين (الحجم غير معروف)',
  'energy.src.snapshot': 'آخر قيمة معروفة',
  'energy.isrc.device_country': 'بلد الشاشة',
  'energy.isrc.workspace_override': 'قيمة مساحة العمل',
  'energy.isrc.timezone': 'من المنطقة الزمنية',
  'energy.isrc.workspace_country': 'بلد مساحة العمل',
  'energy.isrc.world': 'المتوسط العالمي',
  'energy.whatif.title': 'ماذا لو',
  'energy.whatif.intro': 'بناءً على آخر أربعة أسابيع: كم يوفّر إطفاء الشاشات في فترة معينة خلال عام. يُحسب فقط الوقت الذي كانت فيه الشاشات مضاءة فعلًا.',
  'energy.whatif.from': 'الإطفاء من',
  'energy.whatif.to': 'حتى',
  'energy.whatif.days': 'الأيام',
  'energy.whatif.weeknights': 'ليالي أيام العمل (الاثنين–الجمعة)',
  'energy.whatif.weekends': 'عطلة نهاية الأسبوع (من السبت والأحد)',
  'energy.whatif.go': 'احسب',
  'energy.whatif.same': 'اختر ساعتين مختلفتين.',
  'energy.whatif.none': 'لا شيء يستحق الإطفاء في هذه الفترة: شاشاتك مطفأة فيها بالفعل، أو لا يوجد سجل كافٍ بعد.',
  'energy.whatif.fleet': 'إطفاء كل الشاشات في هذه الفترة يوفّر نحو {kwh} ({kg}) في العام.',
  'energy.whatif.line': '{screens} · مضاءة نحو {hours} ساعة أسبوعيًا في هذه الفترة · يوفّر نحو {kwh} ({kg}) في العام',
  'energy.whatif.set_group': 'تحديد جدول طاقة',
  'energy.whatif.set_screen': 'فتح الشاشة',
  'energy.screens_one': 'شاشة واحدة',
  'energy.screens_other': '{n} شاشة',
  'energy.screens_two': 'شاشتان',
  'energy.screens_few': '{n} شاشات',
  'energy.screens_title': 'قدرة الشاشات بالواط',
  'energy.screens_intro': 'قيمة الواط عند الإضاءة وفي الاستعداد لكل شاشة. أدخل قيمة من مواصفات الشاشة أو من عداد كهرباء بدلًا من التقدير، أو اتركها فارغة لاستخدامه.',
  'energy.on_watts': 'الواط عند الإضاءة',
  'energy.standby_watts': 'الواط في الاستعداد',
  'energy.country': 'البلد',
  'energy.datasheet_link': 'المصدر',

  // ---- admin ----
  'admin.plugins.col_source': 'المصدر',

  // ---- energy ----
  'energy.bulk_save': 'تطبيق على المجموعة كلها',
  'energy.bulk_done_one': 'تم الحفظ لشاشة واحدة.',
  'energy.bulk_done_other': 'تم الحفظ لـ {n} شاشة.',
  'energy.bulk_done_two': 'تم الحفظ لشاشتين.',
  'energy.bulk_done_few': 'تم الحفظ لـ {n} شاشات.',
  'energy.settings_title': 'شبكة الكهرباء والقيم الافتراضية',
  'energy.settings_intro': 'يُحسب الكربون بالمتوسط السنوي لكثافة انبعاثات شبكة الكهرباء في بلد الشاشة ({source}). إذا لم يُعرف بلدها يُستخدم بلد مساحة العمل، وإلا فالمتوسط العالمي ({world} جم/كيلوواط ساعة). أدخل قيمتك الخاصة بدلًا منه، مثلًا من عقد الكهرباء لديك.',
  'energy.grid_override': 'قيمة شبكتك (جم CO2e/كيلوواط ساعة)',
  'energy.default_on': 'الواط الافتراضي للشاشات غير المعروفة',
  'energy.default_auto': 'تلقائي ({size} بوصة عند EEI {eei})',
  'energy.default_standby': 'الواط الافتراضي في الاستعداد',
  'energy.admin_only': 'لا يغيّر هذه القيم إلا مسؤول مساحة العمل.',

  // ---- fresh ----
  'fresh.set.admin_only': 'لا يغيّر هذه القيم إلا مسؤول مساحة العمل.',

  // ---- a11y ----
  'a11y.set.admin_only': 'لا يغيّر هذه القيم إلا مسؤول مساحة العمل.',

  // ---- energy ----
  'energy.org_title': 'على مستوى مؤسستك',
  'energy.org_intro': 'كل مساحات العمل معًا: {kwh}، و{kg}، ووفّرت جداول الطاقة {saved}.',
  'energy.method.title': 'كيف تُحسب هذه الأرقام',
  'energy.method.ontime': 'وقت التشغيل: يسجّل الخادم كل دقيقة ما إذا كانت كل شاشة مضاءة، أو مطفأة حسب جدول الطاقة، أو مطفأة لسبب آخر أبلغ عنه المشغّل، أو مجهولة الحالة لأن المشغّل غير متصل. لا يُحسب الوقت المجهول.',
  'energy.method.watts': 'الواط: قيمتك أولًا، ثم القيمة المنشورة من الشركة لطراز الشاشة، ثم تقدير حسب الحجم بمعادلة ملصق الطاقة الأوروبي، ثم افتراض شاشة 55 بوصة. لا تُحسب أجهزة التشغيل وأجهزة الكمبيوتر ومعدات الشبكة ما لم تشملها قيمتك.',
  'energy.method.carbon': 'الكربون: الكيلوواط ساعة × المتوسط السنوي لكثافة انبعاثات الشبكة في بلد الشاشة (Ember)، أو قيمتك الخاصة. هذه هي الطريقة المعتمدة على الموقع.',
  'energy.method.savings': 'التوفير: ساعات الإطفاء حسب الجدول × (الواط عند الإضاءة − الواط في الاستعداد).',
  'energy.method.limits': 'هذه تقديرات للتقارير والتخطيط وليست قيمًا مقاسة. الطريقة الكاملة والمصادر: docs/energy.md.',

  // ---- fresh ----
  'fresh.intro': 'ما تعرضه شاشاتك، ومتى غيّره أحد آخر مرة. الأسوأ أولًا.',
  'fresh.unavailable': 'حداثة المحتوى غير متاحة لمساحة العمل هذه هنا.',
  'fresh.days_one': 'يوم واحد',
  'fresh.days_other': '{n} يوم',
  'fresh.days_two': 'يومان',
  'fresh.days_few': '{n} أيام',
  'fresh.days_many': '{n} يومًا',
  'fresh.dark': 'لم يسجّل أي من محرري مساحة العمل هذه الدخول منذ 90 يومًا (آخر دخول: {date}). تواصل الشاشات العرض، لكن لا أحد يتابعها.',
  'fresh.tile.avg_age': 'متوسط عمر ما عُرض',
  'fresh.tile.stale_screens': 'شاشات محتواها يتقادم',
  'fresh.tile.past_date': 'تذكر تاريخًا مضى',
  'fresh.tile.expired': 'منتهية وما زالت في قائمة تشغيل',
  'fresh.thresholds': 'يُعد المحتوى قديمًا بعد {stale} من الأيام، وقديمًا جدًا بعد {very}. بناءً على ما عُرض خلال آخر {window} من الأيام.',
  'fresh.offenders': 'يحتاج إلى نظرة',
  'fresh.nothing': 'لا شيء يبدو قديمًا. ممتاز.',
  'fresh.playlists': 'قوائم تشغيل تتقادم',
  'fresh.last_changed': 'آخر تغيير {date}',
  'fresh.on_screens_one': 'على شاشة واحدة',
  'fresh.on_screens_other': 'على {n} شاشة',
  'fresh.on_screens_two': 'على شاشتين',
  'fresh.on_screens_few': 'على {n} شاشات',
  'fresh.in_playlists': 'في {names}',
  'fresh.status.fresh': 'حديث',
  'fresh.status.stale': 'قديم',
  'fresh.chip.stale': 'قديم',
  'fresh.status.very_stale': 'قديم جدًا',
  'fresh.chip.very_stale': 'قديم جدًا',
  'fresh.chip.past_date': 'يذكر تاريخًا مضى',
  'fresh.chip.out_of_season': 'في غير موسمه',
  'fresh.why.past_date': 'يذكر "{match}" ({date})، وهو تاريخ مضى.',
  'fresh.why.past_date_inferred': 'يذكر "{match}". آخر تغيير له في {changed}، فيُفهم منه {date}، وهو تاريخ مضى.',
  'fresh.why.past_date_count_one': 'عنصر واحد هنا يذكر تاريخًا مضى.',
  'fresh.why.past_date_count_other': '{n} عنصر هنا يذكر تاريخًا مضى.',
  'fresh.why.past_date_count_two': 'عنصران هنا يذكران تاريخًا مضى.',
  'fresh.why.past_date_count_few': '{n} عناصر هنا تذكر تاريخًا مضى.',
  'fresh.why.past_date_count_many': '{n} عنصرًا هنا يذكر تاريخًا مضى.',
  'fresh.why.out_of_season': 'يذكر {holiday}، وهي في غير موسمها.',
  'fresh.why.expired': 'انتهت صلاحيته ({date}) فلم يعد يُعرض، لكنه ما زال في قائمة تشغيل.',
  'fresh.why.expired_count_one': 'عنصر واحد هنا انتهت صلاحيته وما زال في قائمة التشغيل.',
  'fresh.why.expired_count_other': '{n} عنصر هنا انتهت صلاحيته وما زال في قائمة التشغيل.',
  'fresh.why.expired_count_two': 'عنصران هنا انتهت صلاحيتهما وما زالا في قائمة التشغيل.',
  'fresh.why.expired_count_few': '{n} عناصر هنا انتهت صلاحيتها وما زالت في قائمة التشغيل.',
  'fresh.why.unchanged_one': 'لم يغيّره أحد منذ يوم واحد.',
  'fresh.why.unchanged_other': 'لم يغيّره أحد منذ {n} يوم.',
  'fresh.why.unchanged_two': 'لم يغيّره أحد منذ يومين.',
  'fresh.why.unchanged_few': 'لم يغيّره أحد منذ {n} أيام.',
  'fresh.why.unchanged_many': 'لم يغيّره أحد منذ {n} يومًا.',
  'fresh.why.screen_plays': 'ما عُرض هنا خلال آخر {window} من الأيام مضى على آخر تغيير له {n} من الأيام في المتوسط (مرجّحًا بوقت العرض). الحد {mark}.',
  'fresh.why.screen_assigned': 'مضى على آخر تغيير لقائمة تشغيلها {n} من الأيام في المتوسط (لم تُسجَّل مرات عرض حديثًا). الحد {mark}.',
  'fresh.why.screen_plays_plain': 'ما عُرض خلال آخر {window} من الأيام مضى على آخر تغيير له {n} من الأيام في المتوسط، مرجّحًا بوقت العرض.',
  'fresh.why.screen_assigned_plain': 'لم تُسجَّل مرات عرض حديثًا. مضى على آخر تغيير لقائمة تشغيلها {n} من الأيام في المتوسط.',
  'fresh.why.screen_none': 'لا شيء معيّن ولم يُعرض شيء حديثًا.',
  'fresh.why.screen_live': 'كل ما هنا حي (صفحات ويب، وبث، وأدوات حية) أو مؤجَّل، فلا يتقادم.',
  'fresh.act.remove': 'إزالة من الشاشات',
  'fresh.act.expiry': 'تحديد تاريخ انتهاء',
  'fresh.act.snooze': 'تأجيل…',
  'fresh.act.unsnooze': 'إلغاء التأجيل',
  'fresh.snooze_for_one': 'ليوم واحد',
  'fresh.snooze_for_other': 'لمدة {n} يوم',
  'fresh.snooze_for_two': 'لمدة يومين',
  'fresh.snooze_for_few': 'لمدة {n} أيام',
  'fresh.snooze_for_many': 'لمدة {n} يومًا',
  'fresh.expiry_label': 'إيقاف العرض بعد',
  'fresh.expiry_set': 'سيتوقف عرضه بعد {date}.',
  'fresh.confirm_remove': 'هل تريد إزالة "{name}" من كل الشاشات الآن؟ يبقى في مكتبتك، ويمكنك تحديد تاريخ انتهاء جديد لإعادته.',
  'fresh.removed': 'أُزيل من الشاشات. تتحدّث خلال دقيقة.',
  'fresh.removed_review': 'تم الحفظ. تتحدّث الشاشات بعد الموافقة على التغيير.',
  'fresh.snoozed_toast': 'تم التأجيل. لن يظهر ضمن القديم حتى ذلك الحين.',
  'fresh.snoozed_one': 'واحد مؤجَّل',
  'fresh.snoozed_other': 'المؤجَّل: {n}',
  'fresh.snoozed_until': 'مؤجَّل حتى {date}',

  // ---- os_risk ----
  'os_risk.state.snoozed_until': 'مؤجَّل حتى {date}',

  // ---- fresh ----
  'fresh.set.stale': 'قديم بعد (بالأيام)',
  'fresh.set.very': 'قديم جدًا بعد (بالأيام)',
  'fresh.set.window': 'احتساب مرات العرض من آخر (بالأيام)',
  'fresh.set.digest_ws': 'إرسال الملخص الأسبوعي لمساحة العمل هذه',
  'fresh.digest.mine': 'أرسل إليّ ملخصًا أسبوعيًا بالمحتوى الذي يتقادم',
  'fresh.digest.no_email': 'البريد غير مضبوط على هذا الخادم، فلا يُرسل أي ملخص. كل ما في هذه الصفحة يعمل رغم ذلك.',
  'fresh.digest.alerts_off': 'أوقفت رسائل التنبيه لحسابك، فلا يُرسل أي ملخص.',

  // ---- os_updates ----
  'os_updates.intro': 'تحديثات نظام التشغيل لكل شاشات مساحة العمل هذه: ما ينتظر التثبيت، وما يحتاج إلى إعادة تشغيل، والسياسة التي تتبعها كل شاشة.',
  'os_updates.tile.capable': 'شاشات يمكن تحديثها',
  'os_updates.tile.with_updates': 'لها تحديثات',
  'os_updates.tile.with_security': 'لها تحديثات أمان',
  'os_updates.tile.reboot_needed': 'تحتاج إلى إعادة تشغيل',
  'os_updates.col.reboot': 'تحتاج إلى إعادة تشغيل',
  'os_updates.tile.failed': 'فشل آخر تحديث',
  'os_updates.ws.title': 'افتراضي مساحة العمل',
  'os_updates.source.workspace': 'افتراضي مساحة العمل',
  'os_updates.ws.hint': 'تتبع هذا الشاشات التي ليست لها سياسة تحديث خاصة ولا سياسة من مجموعة. تُثبَّت التحديثات التلقائية في هذا الوقت بتوقيت الجهاز (الفارغ = 03:00)، ولا يُعاد التشغيل إلا عند اللزوم.',
  'os_updates.ws.admin_only': 'لا يغيّر افتراضي مساحة العمل إلا مسؤول فيها.',
  'os_updates.ws.confirm.security': 'هل تريد تثبيت تحديثات الأمان تلقائيًا على كل شاشة تتبع افتراضي مساحة العمل؟',
  'os_updates.ws.confirm.all': 'هل تريد تثبيت كل تحديثات نظام التشغيل تلقائيًا على كل شاشة تتبع افتراضي مساحة العمل؟ جرّب "كل التحديثات" على شاشة واحدة قبل تعميمها.',
  'os_updates.time_label': 'الوقت (بتوقيت الجهاز)',
  'os_updates.policy.inherit_workspace': 'استخدام افتراضي مساحة العمل',
  'os_updates.source.device': 'محددة لهذه الشاشة',
  'os_updates.source.group': 'من مجموعة',
  'os_updates.source.default': 'الافتراضي',
  'os_updates.at_time': 'في {time}',
  'os_updates.screens.none': 'لا يمكن تحديث نظام أي شاشة في مساحة العمل هذه من هنا بعد.',
  'os_updates.not_capable_one': 'شاشة واحدة لا يمكن تحديث نظامها من هنا (مشغّل Raspberry Pi وحده يدعم ذلك)',
  'os_updates.not_capable_other': '{n} شاشة لا يمكن تحديث نظامها من هنا (مشغّل Raspberry Pi وحده يدعم ذلك)',
  'os_updates.not_capable_two': 'شاشتان لا يمكن تحديث نظامهما من هنا (مشغّل Raspberry Pi وحده يدعم ذلك)',
  'os_updates.not_capable_few': '{n} شاشات لا يمكن تحديث نظامها من هنا (مشغّل Raspberry Pi وحده يدعم ذلك)',
  'os_updates.reported_updates_one': 'تُبلغ عن تحديث معلّق واحد',
  'os_updates.reported_updates_other': 'تُبلغ عن {n} تحديث معلّق',
  'os_updates.reported_updates_two': 'تُبلغ عن تحديثين معلّقين',
  'os_updates.reported_updates_few': 'تُبلغ عن {n} تحديثات معلّقة',
  'os_updates.reported_updates_many': 'تُبلغ عن {n} تحديثًا معلّقًا',
  'os_updates.stale': 'مضى على آخر تقرير أكثر من 3 أيام',
  'os_updates.no_report': 'لا يوجد تقرير بعد',
  'os_updates.last.running': 'جارٍ منذ {date}',
  'os_updates.last.done': 'اكتمل {date}',
  'os_updates.last.failed': 'فشل {date}',
  'os_updates.col.updates': 'المعلّقة',

  // ---- os_risk ----
  'os_risk.state.pending': 'معلّقة',
  'os_risk.state.pending_until': 'المعلّقة',

  // ---- os_updates ----
  'os_updates.col.last': 'آخر تحديث',
  'os_updates.col.policy': 'السياسة',
  'os_updates.install_security_short': 'تثبيت تحديثات الأمان',
  'os_updates.install_all_short': 'تثبيت الكل',
  'os_updates.bulk.check_all': 'فحص الكل الآن',
  'os_updates.bulk.install_security_one': 'تثبيت تحديثات الأمان على شاشة واحدة',
  'os_updates.bulk.install_security_other': 'تثبيت تحديثات الأمان على {n} شاشة',
  'os_updates.bulk.install_security_two': 'تثبيت تحديثات الأمان على شاشتين',
  'os_updates.bulk.install_security_few': 'تثبيت تحديثات الأمان على {n} شاشات',
  'os_updates.bulk.confirm_security_one': 'هل تريد تثبيت تحديثات الأمان المعلّقة على شاشة واحدة متصلة الآن؟ تواصل العرض أثناء التثبيت، ثم تُعيد التشغيل إذا لزم الأمر.',
  'os_updates.bulk.confirm_security_other': 'هل تريد تثبيت تحديثات الأمان المعلّقة على {n} شاشة متصلة الآن؟ تواصل كل منها العرض أثناء التثبيت، ثم تُعيد التشغيل إذا لزم الأمر.',
  'os_updates.bulk.confirm_security_two': 'هل تريد تثبيت تحديثات الأمان المعلّقة على شاشتين متصلتين الآن؟ تواصل كل منهما العرض أثناء التثبيت، ثم تُعيد التشغيل إذا لزم الأمر.',
  'os_updates.bulk.confirm_security_few': 'هل تريد تثبيت تحديثات الأمان المعلّقة على {n} شاشات متصلة الآن؟ تواصل كل منها العرض أثناء التثبيت، ثم تُعيد التشغيل إذا لزم الأمر.',
  'os_updates.toast.checking_n_one': 'جارٍ فحص تحديثات شاشة واحدة.',
  'os_updates.toast.checking_n_other': 'جارٍ فحص تحديثات {n} شاشة.',
  'os_updates.toast.checking_n_two': 'جارٍ فحص تحديثات شاشتين.',
  'os_updates.toast.checking_n_few': 'جارٍ فحص تحديثات {n} شاشات.',
  'os_updates.toast.installing_n_one': 'بدأ تحديث نظام التشغيل على شاشة واحدة.',
  'os_updates.toast.installing_n_other': 'بدأ تحديث نظام التشغيل على {n} شاشة.',
  'os_updates.toast.installing_n_two': 'بدأ تحديث نظام التشغيل على شاشتين.',
  'os_updates.toast.installing_n_few': 'بدأ تحديث نظام التشغيل على {n} شاشات.',
  'os_updates.toast.ws_saved': 'تم حفظ سياسة تحديث النظام لمساحة العمل.',
  'os_updates.toast.group_saved': 'تم حفظ سياسة تحديث النظام للمجموعة.',
  'os_updates.toast.save_failed': 'تعذّر الحفظ.',

  // ---- private_ai ----
  'private_ai.save_failed': 'تعذّر الحفظ.',

  // ---- os_updates ----
  'os_updates.toast.load_failed': 'تعذّر تحميل تحديثات نظام التشغيل.',
  'os_updates.err.no_answer': 'لم يؤكد الخادم الأمر.',
  'os_updates.groups.none': 'لا توجد مجموعات في مساحة العمل هذه.',

  // ---- sitecache ----
  'sitecache.no_groups': 'لا توجد مجموعات في مساحة العمل هذه.',

  // ---- os_updates ----
  'os_updates.members_count_one': 'شاشة واحدة، يمكن تحديث {capable}',
  'os_updates.members_count_other': '{n} شاشة، يمكن تحديث {capable}',
  'os_updates.members_count_two': 'شاشتان، يمكن تحديث {capable}',
  'os_updates.members_count_few': '{n} شاشات، يمكن تحديث {capable}',
  'os_updates.group_modal.title': 'تحديثات نظام التشغيل: {name}',
  'os_updates.group_modal.hint': 'تتبع هذا كل شاشة في المجموعة ليست لها سياسة خاصة. تفعيل التثبيت التلقائي يحتاج إلى مسؤول مساحة العمل.',

  // ---- os_risk ----
  'os_risk.title': 'نتائج الأمان',
  'os_risk.status.none': 'لا يوجد قبول مسجَّل للمخاطر. تبقى النتائج المفتوحة معلّقة حتى يقبل مسؤول المؤسسة المخاطر أو يؤجلها أحد.',
  'os_risk.status.current': 'قبل {name} المخاطر في {date}. ينتهي القبول في {expires} (تاريخ التجديد {renewal} من كل عام).',
  'os_risk.status.renewal_due': 'حان وقت التجديد: قبول المخاطر الذي سجّله {name} في {date} ينتهي في {expires}. جدّده لتُضم إليه النتائج المؤجَّلة.',
  'os_risk.status.overdue': 'تأخر التجديد: قبول المخاطر الذي سجّله {name} في {date} انتهى في {expires}.',
  'os_risk.tile.accepted': 'مقبولة وسارية',
  'os_risk.tile.pending': 'معلّقة أو مؤجَّلة (المؤجَّل {snoozed})',
  'os_risk.tile.overdue': 'تأخر تجديدها',
  'os_risk.state.accepted': 'مقبولة',
  'os_risk.state.accepted_until': 'مقبولة حتى {date}',
  'os_risk.state.snoozed': 'مؤجَّلة',
  'os_risk.state.overdue': 'متأخرة',
  'os_risk.state.overdue_until': 'متأخرة منذ {date}',
  'os_risk.code.os_upgrade_failed': 'فشل آخر تحديث لنظام التشغيل',
  'os_risk.code.old_security_patch': 'تصحيح أمان قديم',
  'os_risk.code.os_security_updates': 'تحديثات أمان بانتظار التثبيت',
  'os_risk.code.reboot_required': 'إعادة تشغيل لازمة لإكمال التحديثات',
  'os_risk.code.all': 'كل نتائج الأمان',
  'os_risk.col.finding': 'النتيجة',
  'os_risk.none_open': 'لا توجد نتائج أمان مفتوحة على شاشات مساحة العمل هذه.',
  'os_risk.org_admin_only': 'لا يمكن إلا لمسؤول المؤسسة قبول المخاطر أو التأجيل على مستوى المؤسسة أو تغيير تاريخ التجديد.',
  'os_risk.org_snoozes': 'مؤجَّلة على مستوى المؤسسة:',
  'os_risk.org_snooze_line': '{what} حتى {date}، بواسطة {name}: {reason}',
  'os_risk.days_one': 'يوم واحد',
  'os_risk.days_other': '{n} يوم',
  'os_risk.days_two': 'يومان',
  'os_risk.days_few': '{n} أيام',
  'os_risk.days_many': '{n} يومًا',
  'os_risk.snooze.title': 'تأجيل نتيجة',
  'os_risk.snooze.button': 'تأجيل',
  'os_risk.snooze.org_button': 'تأجيل على مستوى المؤسسة',
  'os_risk.snooze.end': 'إنهاء التأجيل',
  'os_risk.snooze.what': 'تأجيل {what} {where}. تظهر كمؤجَّلة لا كمقبولة، وتعود عند انتهاء التأجيل.',
  'os_risk.snooze.where_device': 'على {name}',
  'os_risk.snooze.where_org': 'على كل شاشات المؤسسة',
  'os_risk.snooze.reason': 'السبب',

  // ---- forecast ----
  'forecast.why': 'السبب',

  // ---- os_risk ----
  'os_risk.snooze.reason_ph': 'مثال: تصحيح الشركة المصنّعة مجدول في فترة الصيانة القادمة',
  'os_risk.snooze.hint': 'يُسجَّل من أجّلها ومتى ولماذا. عند التجديد التالي تُضم التأجيلات المفتوحة إلى قبول المخاطر.',
  'os_risk.snooze.need_reason': 'اذكر سبب التأجيل.',
  'os_risk.snooze.by': 'بواسطة {name}: {reason}',
  'os_risk.accept.title': 'قبول المخاطر',
  'os_risk.accept.button': 'قبول المخاطر',
  'os_risk.accept.intro': 'يسجّل هذا، باسم المؤسسة كلها، أنك تقبل مخاطر نتائج الأمان المفتوحة أدناه حتى تاريخ التجديد السنوي.',
  'os_risk.accept.intro_renew': 'يجدّد هذا قبول المؤسسة للمخاطر: يأخذ لقطة جديدة للنتائج المفتوحة أدناه، ويضم إليه كل تأجيل مفتوح، ويسري حتى تاريخ التجديد التالي.',
  'os_risk.accept.covers': 'يشمل: النتائج {findings}، الشاشات {screens}.',
  'os_risk.accept.type': 'اكتب "{phrase}" للتأكيد',
  'os_risk.accept.hint': 'يُحفظ اسمك والوقت وهذه القائمة نفسها كسجل. النتائج التي تظهر لاحقًا تبقى معلّقة حتى التجديد التالي.',
  'os_risk.accept.button_renew': 'تجديد قبول المخاطر',
  'os_risk.accept.not_yet': 'يُفتح التجديد في {date}.',
  'os_risk.settings.title': 'تاريخ التجديد ومدة التأجيل',
  'os_risk.settings.renewal': 'تاريخ التجديد السنوي (MM-DD)',
  'os_risk.settings.max': 'أطول تأجيل',
  'os_risk.settings.hint': 'تاريخ التجديد واحد لكل شاشات المؤسسة. يسري التغيير من التجديد التالي، ويحتفظ القبول الحالي بتاريخ انتهائه.',
  'os_risk.history.button': 'سجلات القبول',
  'os_risk.history.line': '{date}، {name}: النتائج {findings}، الشاشات {screens}، ينتهي في {expires}',
  'os_risk.history.statement': 'النص المكتوب: "{statement}". التأجيلات المضمومة: {rolled}.',
  'os_risk.history.none': 'لا توجد سجلات قبول بعد.',
  'os_risk.toast.snoozed': 'تم التأجيل.',
  'os_risk.toast.ended': 'انتهى التأجيل.',
  'os_risk.toast.accepted': 'تم قبول المخاطر حتى {date}.',
  'os_risk.toast.settings_saved': 'تم الحفظ.',

  // ---- servers ----
  'servers.saved': 'تم الحفظ.',

  // ---- corp ----
  'corp.em.saved': 'تم الحفظ.',

  // ---- a11y ----
  'a11y.saved': 'تم الحفظ.',

  // ---- sitecache ----
  'sitecache.saved_ok': 'تم الحفظ.',

  // ---- wifi ----
  'wifi.section_title': 'شبكات Wi-Fi',
  'wifi.section_title_tip': 'الشبكات التي يجب أن تعرفها هذه الشاشة. لا يُضاف أو يُغيَّر أو يُزال إلا ما في هذه القائمة، وتبقى الشبكات المضبوطة يدويًا على الشاشة كما هي.',
  'wifi.intro': 'لا تُدار إلا الشبكات المضافة هنا. تحتفظ الشاشة بالشبكة المتصلة بها حتى يتأكد عمل شبكة أخرى من القائمة، فلا تقطع كلمة مرور خاطئة اتصالها.',
  'wifi.empty': 'لا توجد شبكات مُدارة.',
  'wifi.add': 'إضافة شبكة',
  'wifi.ssid': 'اسم الشبكة (SSID)',
  'wifi.security_wpa2': 'WPA2 (بكلمة مرور)',
  'wifi.security_wpa3': 'WPA3 (بكلمة مرور)',
  'wifi.security_open': 'مفتوحة (بلا كلمة مرور)',
  'wifi.password_keep': 'دون تغيير',
  'wifi.priority': 'الأولوية (0–100)',
  'wifi.priority_short': 'الأولوية {n}',
  'wifi.hidden': 'شبكة مخفية (لا تبث اسمها)',
  'wifi.hidden_short': 'مخفية',

  // ---- admin ----
  'admin.plan_hidden': 'مخفية',

  // ---- wifi ----
  'wifi.confirm_remove': 'هل تريد إزالة "{ssid}" من هذه الشاشة؟ تنساها الشاشة إلا إذا كانت متصلة بها الآن، فتحتفظ بها حتى تعمل شبكة مُدارة أخرى.',
  'wifi.saved_delivered': 'تم الحفظ والإرسال إلى الشاشة',
  'wifi.saved_offline': 'تم الحفظ. تستلمه الشاشة عند اتصالها التالي.',
  'wifi.saved_insecure': 'تم الحفظ دون إرسال: اتصال الشاشة ليس عبر HTTPS.',
  'wifi.insecure_allowed': 'الخيار WIFI_ALLOW_INSECURE مفعّل على هذا الخادم: تُرسل كلمات مرور Wi-Fi إلى الشاشات دون HTTPS.',
  'wifi.not_https': 'لم تُرسل: اتصال هذه الشاشة بالخادم ليس عبر HTTPS. شغّل ScreenTinker عبر HTTPS (‏certs/cert.pem)، أو ضعه خلف وكيل عكسي على هذا الجهاز أو شبكتك المحلية أو Cloudflare يرسل X-Forwarded-Proto: https. إذا كان الخادم يعمل على شبكة محلية موثوقة فقط، يمكنك ضبط WIFI_ALLOW_INSECURE=1 بدلًا من ذلك.',
  'wifi.mode.owner': 'تدير هذه الشاشة Wi-Fi بصفتها مالك الجهاز: تُحفظ الشبكات ويُبدَّل بينها بشكل موثوق.',
  'wifi.mode.direct': 'تحفظ هذه الشاشة الشبكات مباشرة (Android 9 أو أقدم).',
  'wifi.mode.suggestions': 'اقتراح دون إلزام: في Android 10 والأحدث تستطيع هذه الشاشة اقتراح الشبكات فقط، وقد يرفضها Android. اجعل المشغّل مالك الجهاز لإدارتها بشكل موثوق.',
  'wifi.mode.unsupported': 'لا تستطيع هذه الشاشة إدارة شبكات Wi-Fi.',
  'wifi.status.pending': 'بانتظار الشاشة',
  'wifi.status.applied': 'محفوظة على الشاشة',
  'wifi.status.suggested': 'مقترحة على Android',
  'wifi.status.deferred': 'مؤجلة مؤقتًا',
  'wifi.status.unsupported': 'غير مدعومة هنا',
  'wifi.status.not_delivered': 'لم تُرسل',
  'wifi.reason.insecure_connection': 'الاتصال ليس عبر HTTPS.',
  'wifi.reason.password_unreadable': 'لم يعد بالإمكان قراءة كلمة مرور محفوظة (تغيّر JWT_SECRET على الخادم). أدخلها من جديد.',
  'wifi.reason.connected_network_in_use': 'الشاشة متصلة بهذه الشبكة. ينتظر التغيير حتى تعمل شبكة مُدارة أخرى أو ينقطع هذا الاتصال.',
  'wifi.reason.wpa3_needs_android_10': 'يحتاج WPA3 إلى Android 10 أو أحدث.',
  'wifi.reason.hidden_needs_android_11': 'لا يمكن اقتراح شبكة مخفية إلا على Android 11 أو أحدث.',
  'wifi.reason.rejected_by_android': 'رفض Android الشبكة.',
  'wifi.reason.permission_denied': 'لا يُسمح للمشغّل بتغيير Wi-Fi.',
  'wifi.reason.wifi_off': 'شبكة Wi-Fi متوقفة على الشاشة.',
  'wifi.reason.already_configured_by_hand': 'ضُبطت شبكة بهذا الاسم يدويًا على الشاشة، فتُركت كما هي. أزلها من الشاشة لإدارتها من هنا.',
  'wifi.reason.connected_network_unknown': 'لا تعرف الشاشة أي شبكة Wi-Fi تتصل بها (يخفيها Android دون إذن الموقع)، فلا تغيّر شيئًا ما دام اتصالها عبر Wi-Fi. امنح المشغّل إذن الموقع لحل ذلك.',
  'wifi.reason.wpa3_needs_android_11': 'تحتاج شبكة WPA3 المحفوظة إلى Android 11 أو أحدث (يكفي Android 10 للاقتراح).',
  'wifi.reason.hex_key_needs_saved_network': 'المفتاح السداسي عشري المكوّن من 64 خانة يمكن حفظه فقط لا اقتراحه. استخدم عبارة المرور، أو اجعل المشغّل مالك الجهاز.',
  'wifi.reason.waiting_for_other_network': 'ما زالت شبكة مُدارة أخرى على هذه الشاشة تحمل هذا الاسم. يسري التغيير بعد إزالتها.',

  // ---- enroll ----
  'enroll.title': 'الإضافة التلقائية للشاشات',
  'enroll.desc': 'يتيح مفتاح التسجيل للشاشة أن تضيف نفسها إلى مساحة العمل هذه عند أول تشغيل، دون رمز إقران. ضع المفتاح في مثبّت Raspberry Pi أو صورة قرص أو متصفح كشك، وستظهر هنا كل شاشة تبدأ به.',
  'enroll.security_note': 'كل من لديه المفتاح يستطيع إضافة شاشات إلى مساحة العمل هذه حتى تنتهي صلاحيته أو يُستنفد أو يُلغى. حدد حدًا وتاريخ انتهاء، وألغِ أي مفتاح لم تعد تحتاجه.',
  'enroll.f_name_placeholder': 'مثال: تجهيز المتاجر، ديسمبر',
  'enroll.f_max_uses': 'عدد الشاشات المسموح بإضافتها',
  'enroll.f_max_uses_placeholder': 'بلا حد',

  // ---- corp ----
  'corp.hq.no_limit': 'بلا حد',

  // ---- enroll ----
  'enroll.f_expiry': 'ينتهي',
  'enroll.col_expires': 'ينتهي',

  // ---- support ----
  'support.col_expires': 'ينتهي',

  // ---- enroll ----
  'enroll.f_group': 'إضافة الشاشات إلى المجموعة',
  'enroll.f_playlist': 'عرض قائمة التشغيل',
  'enroll.f_name_prefix': 'تسمية الشاشات',
  'enroll.f_name_prefix_placeholder': 'مثال: الردهة (الردهة 1، الردهة 2...)',
  'enroll.expiry_1d': 'خلال يوم واحد',
  'enroll.expiry_7d': 'خلال 7 أيام',
  'enroll.expiry_30d': 'خلال 30 يومًا',
  'enroll.expiry_90d': 'خلال 90 يومًا',
  'enroll.expiry_365d': 'خلال سنة',
  'enroll.create': 'إنشاء مفتاح تسجيل',
  'enroll.name_required': 'أعطِ المفتاح اسمًا.',
  'enroll.created_toast': 'تم إنشاء مفتاح التسجيل',
  'enroll.secret_title': 'مفتاح التسجيل الجديد',
  'enroll.secret_warning': 'لن يظهر المفتاح إلا هذه المرة. انسخه الآن، فالخادم لا يحتفظ إلا ببصمته.',
  'enroll.web_url_label': 'عنوان مشغّل الويب',
  'enroll.web_url_hint': 'يأتي المفتاح بعد علامة # فلا يُرسل أبدًا إلى الخادم أو سجل الوكيل عند تحميل الصفحة. يزيله المشغّل من العنوان بعد استخدامه.',
  'enroll.pi_cmd_label': 'أمر تثبيت Raspberry Pi (المشغّل الأصلي)',
  'enroll.pi_cmd_hint': 'شغّله على جهاز Pi. يُحفظ المفتاح في سجل أوامر الطرفية، فامسحه أو دع المفتاح تنتهي صلاحيته.',
  'enroll.col_defaults': 'إعدادات الشاشات الجديدة',
  'enroll.col_uses': 'الاستخدام',
  'enroll.default_group_is': 'المجموعة {name}',
  'enroll.default_playlist_is': 'قائمة التشغيل {name}',
  'enroll.name_prefix_is': 'الاسم {prefix} N',
  'enroll.no_defaults': 'لا شيء إضافي',
  'enroll.uses_unlimited': '{n} (بلا حد)',
  'enroll.uses_of': '{n} من {max}',
  'enroll.state_revoked': 'مُلغى',

  // ---- scim ----
  'scim.token_revoked': 'مُلغى',

  // ---- enroll ----
  'enroll.state_used_up': 'مستنفد',
  'enroll.none': 'لا توجد مفاتيح تسجيل بعد.',
  'enroll.revoke': 'إلغاء المفتاح',

  // ---- scim ----
  'scim.revoke': 'إلغاء الرمز',

  // ---- enroll ----
  'enroll.revoke_confirm': 'هل تريد إلغاء مفتاح التسجيل هذا؟ تبقى الشاشات التي أضافها، ولا يمكن لشاشة جديدة استخدامه.',
  'enroll.revoked_toast': 'تم إلغاء مفتاح التسجيل',

  // ---- passkey ----
  'passkey.signin': 'تسجيل الدخول بمفتاح مرور',
  'passkey.simple_menu': 'تسجيل الدخول بمفتاح مرور',
  'passkey.mfa_use': 'استخدام مفتاح مرور بدلًا من ذلك',
  'passkey.err_signin': 'تعذّر تسجيل الدخول بمفتاح المرور هذا. حاول من جديد أو استخدم كلمة المرور.',
  'passkey.err_expired': 'استغرق ذلك وقتًا أطول من اللازم. حاول من جديد.',
  'passkey.err_cancelled': 'تم الإلغاء.',
  'passkey.err_exists': 'يوجد مفتاح مرور لحسابك على هذا الجهاز بالفعل.',
  'passkey.err_create': 'تعذّر على متصفحك إنشاء مفتاح المرور.',
  'passkey.unavailable': 'مفاتيح المرور غير متاحة على هذا الخادم.',
  'passkey.admin_no_app_url': 'تحتاج مفاتيح المرور إلى عنوان عام ثابت لهذا الخادم، ولم يُحدد عنوان. اضبط APP_URL على العنوان الذي يستخدمه الناس (مثل https://signage.example.com) ثم أعد التشغيل. حتى ذلك الحين تبقى متوقفة، كي لا ترتبط بأي عنوان يدّعيه طلب ما.',
  'passkey.admin_insecure': 'تحتاج مفاتيح المرور إلى HTTPS. يستخدم APP_URL بروتوكول http العادي الذي لا تسمح به المتصفحات إلا مع localhost. شغّل الخادم عبر HTTPS واضبط APP_URL على عنوان https://.',
  'passkey.admin_ip': 'لا يمكن ربط مفاتيح المرور بعنوان IP. أعطِ هذا الخادم اسم مضيف (ولو محليًا) واضبط APP_URL عليه.',
  'passkey.admin_bad_app_url': 'قيمة APP_URL ليست عنوانًا صالحًا، لذا مفاتيح المرور متوقفة. صحّحها ثم أعد التشغيل.',
  'passkey.title': 'مفاتيح المرور',

  // ---- trust ----
  'trust.id.passkeys': 'مفاتيح المرور',

  // ---- passkey ----
  'passkey.desc': 'سجّل الدخول ببصمتك أو وجهك أو رمز PIN للجهاز أو مفتاح أمان بدلًا من كلمة المرور. ويحل مفتاح المرور أيضًا محل رمز التحقق بخطوتين.',
  'passkey.none': 'لا توجد مفاتيح مرور بعد.',
  'passkey.sso_only_note': 'تشترط مؤسستك تسجيل الدخول الموحّد، فلا يمكن استخدام مفاتيح المرور مع هذا الحساب.',
  'passkey.sso_account_note': 'تسجّل الدخول عبر مزوّد الهوية لديك، وهو من يدير مفاتيح المرور والتحقق بخطوتين.',
  'passkey.synced': 'متزامن',
  'passkey.added_on': 'أُضيف {date}',
  'passkey.last_used': 'آخر استخدام {date}',
  'passkey.never_used': 'لم يُستخدم بعد',
  'passkey.rename_prompt': 'اسم مفتاح المرور',
  'passkey.remove_confirm': 'هل تريد إزالة مفتاح المرور "{name}"؟ سيُسجَّل خروج كل جهاز آخر مسجّل الدخول إلى حسابك.',
  'passkey.removed_toast': 'أُزيل مفتاح المرور، وسُجّل خروج الجلسات الأخرى.',
  'passkey.not_in_app': 'مفاتيح المرور غير متاحة في تطبيق المدير بعد. أضف مفتاحًا من متصفح ويب.',
  'passkey.browser_unsupported': 'لا يستطيع هذا المتصفح إنشاء مفاتيح مرور.',
  'passkey.wrong_address': 'تعمل مفاتيح المرور لهذا الخادم على {origin}. افتحه هناك لإضافة مفتاح.',
  'passkey.limit': 'بلغت أقصى عدد لمفاتيح المرور في الحساب ({n}). أزل واحدًا لإضافة آخر.',
  'passkey.add': 'إضافة مفتاح مرور',
  'passkey.reauth_prompt': 'للتأكد من هويتك: أدخل كلمة مرورك الحالية، ثم اتبع خطوات المتصفح.',
  'passkey.reauth_prompt_totp': 'للتأكد من هويتك: أدخل كلمة مرورك الحالية ورمزًا من تطبيق المصادقة، ثم اتبع خطوات المتصفح.',
  'passkey.create': 'إنشاء مفتاح مرور',
  'passkey.password_required': 'أدخل كلمة مرورك الحالية.',
  'passkey.added_toast': 'أُضيف مفتاح المرور. يمكنك استخدامه عند تسجيل الدخول التالي.',
  'passkey.simple_title': 'تسجيل الدخول دون كلمة مرور',
  'passkey.simple_intro': 'جهّز مفتاح مرور لتسجّل الدخول في المرة القادمة ببصمتك أو وجهك أو هاتفك بدلًا من كتابة كلمة المرور.',
  'passkey.simple_have': 'مفاتيح المرور على هذا الحساب: {n}',
  'passkey.simple_password': 'أولًا، كلمة مرورك الحالية',
  'passkey.simple_set_up': 'إعداد مفتاح مرور',
  'passkey.simple_follow_browser': 'اتبع الخطوات التي يعرضها متصفحك…',
  'passkey.simple_done_title': 'مفتاح المرور جاهز',
  'passkey.simple_done_body': 'في المرة القادمة اختر "تسجيل الدخول بمفتاح مرور" في صفحة الدخول.',

  // ---- sso ----
  'sso.title': 'تسجيل الدخول الموحّد',

  // ---- trust ----
  'trust.id.sso': 'تسجيل الدخول الموحّد',
  'trust.feature.sso': 'تسجيل الدخول الموحّد',

  // ---- sso ----
  'sso.blurb': 'اسمح لفريقك بالدخول عبر مزوّد الهوية لديكم. كل من يستخدم بريدًا على أحد نطاقاتك يُحوَّل إليه بدلًا من طلب كلمة مرور.',
  'sso.add': 'إضافة مزوّد',
  'sso.none': 'لم يُضبط أي مزوّد بعد.',
  'sso.create': 'إضافة المزوّد',
  'sso.save_failed': 'تعذّر حفظ المزوّد.',
  'sso.load_failed': 'تعذّر تحميل إعدادات تسجيل الدخول الموحّد.',
  'sso.missing_fields': 'الاسم وجهة الإصدار ومعرّف العميل مطلوبة.',
  'sso.confirm_delete': 'هل تريد إزالة هذا المزوّد؟ لن يتمكن من يسجّلون الدخول به من استخدامه بعد ذلك.',
  'sso.domains_label': 'نطاقات البريد',
  'sso.f_domains': 'نطاقات البريد',
  'sso.domains_heading': 'نطاقات تسجيل الدخول',
  'sso.removed': 'تمت الإزالة.',
  'sso.only_stranded': "أصبح تسجيل الدخول الموحّد إلزاميًا.\n\nالأعضاء التالون ليسوا على نطاق موثّق، فلم يعد بإمكانهم الدخول إطلاقًا:\n\n{list}\n\nوثّق نطاقهم، أو أزلهم من هذه المؤسسة.",
  'sso.only_heading': 'إلزام تسجيل الدخول الموحّد',
  'sso.only_enable': 'إلزام تسجيل الدخول الموحّد',
  'sso.only_help': 'عند تفعيل الإلزام لا يدخل المستخدمون على نطاقاتك الموثّقة إلا عبر مزوّد الهوية لديك، ولا تعمل كلمة المرور. يبقى التحقق المتعدد وسحب الوصول بيد المزوّد.',
  'sso.only_on': 'تسجيل الدخول الموحّد إلزامي لنطاقاتك الموثّقة.',
  'sso.only_off': 'ما زال الدخول بكلمة المرور متاحًا إلى جانب تسجيل الدخول الموحّد.',
  'sso.only_confirm': "هل تريد إلزام كل من على نطاقاتك الموثّقة بتسجيل الدخول الموحّد؟\n\nتتوقف كلمات المرور عن العمل عند دخولهم التالي، وتستمر الجلسات المفتوحة حتى تنتهي. يحتاج إيقاف هذا لاحقًا إلى موافقة القائمين على هذا الخادم، فتأكد أولًا من أن مزوّد الهوية يعمل.",
  'sso.only_needs_domain': 'وثّق نطاق تسجيل دخول أولًا، وإلا فلن يتمكن أحد من الدخول.',
  'sso.only_remove_help': 'إيقاف هذا يعيد الدخول بكلمة المرور، لذا يحتاج إلى موافقة القائمين على هذا الخادم.',
  'sso.only_request': 'طلب إيقاف إلزام تسجيل الدخول الموحّد',
  'sso.only_reason_prompt': 'لماذا تحتاج إلى إعادة الدخول بكلمة المرور؟ (اختياري، لكنه يساعد المراجع)',
  'sso.only_requested': 'أُرسل الطلب. يبقى تسجيل الدخول الموحّد إلزاميًا حتى الموافقة.',
  'sso.only_pending': 'يوجد طلب لإيقاف إلزام تسجيل الدخول الموحّد بانتظار الموافقة. لا يتغير شيء حتى ذلك الحين.',
  'sso.only_cancel': 'سحب الطلب',
  'sso.only_cancelled': 'تم سحب الطلب.',
  'sso.domain_join_label': 'إضافة من على نطاقاتنا الموثّقة عند دخولهم بأزرار هذا الخادم',
  'sso.domain_join_help': 'من يسجّل الدخول لأول مرة من أحد نطاقاتك الموثّقة بزر الدخول الخاص بهذا الخادم (مثل تسجيل الدخول عبر Google) ينضم إلى هذه المؤسسة كمشاهد، بدلًا من الحصول على مساحة عمل فارغة. الدخول عبر مزوّدك يفعل ذلك دائمًا. لا تُنقل الحسابات الموجودة أبدًا، ويبقى من أزلتهم خارجها حتى تدعوهم من جديد.',
  'sso.domain_join_needs_domain': 'لا أثر لهذا حتى يُوثَّق نطاق تسجيل دخول.',
  'sso.domain_join_on': 'سينضم من على نطاقاتك الموثّقة إلى هذه المؤسسة عند أول دخول.',
  'sso.domain_join_off': 'لم يعد يضيف الأشخاص إلى هذه المؤسسة إلا مزوّدك.',
  'sso.domain_verified': 'موثّق',
  'sso.domain_pending': 'غير موثّق، ولا يحوّل أحدًا بعد',
  'sso.unverified_warning': 'بعض النطاقات غير موثّقة بعد، فلا يُحوَّل أحد إلى هذا المزوّد حسب بريده.',
  'sso.verifying': 'جارٍ فحص DNS…',
  'sso.verify_failed': 'تعذّر توثيق النطاق.',
  'sso.domain_verified_toast': 'تم توثيق {domain}.',
  'sso.dns_instructions': 'انشر سجل TXT هذا في DNS الخاص بالنطاق، ثم اضغط على "تحقق". تنتهي صلاحية المطالبة بعد 8 ساعات.',
  'sso.callback_label': 'عنوان إعادة التوجيه (Redirect URI): أضفه لدى مزوّدك',
  'sso.f_name': 'الاسم المعروض',
  'sso.f_issuer': 'عنوان جهة الإصدار (Issuer URL)',
  'sso.f_issuer_hint': 'العنوان الأساسي الذي يصف ‎/.well-known/openid-configuration تحته مزوّدك. نتحقق منه قبل الحفظ.',
  'sso.f_client_secret': 'سر العميل (اختياري)',
  'sso.f_client_secret_hint': 'اتركه فارغًا للعميل العام، فنحن نستخدم PKCE ولا يلزم سر. يُحفظ مشفّرًا ولا يظهر مرة أخرى.',
  'sso.f_domains_hint': 'تفصل بينها فواصل. كل من بريده على هذه النطاقات يُحوَّل إلى هذا المزوّد.',
  'sso.save': 'حفظ التغييرات',

  // ---- admin ----
  'admin.promo.save': 'حفظ التغييرات',

  // ---- translate ----
  'translate.save': 'حفظ التغييرات',

  // ---- sso ----
  'sso.secret_set': 'يوجد سر محفوظ، اتركه فارغًا للإبقاء عليه',
  'sso.secret_none': 'لا يوجد سر (عميل عام)',
  'sso.secret_edit_hint': 'اتركه فارغًا للإبقاء على السر الحالي، أو اكتب سرًا جديدًا لاستبداله.',
  'sso.secret_clear': 'إزالة السر المحفوظ (استخدام عميل عام)',
  'sso.testing': 'جارٍ فحص المزوّد…',
  'sso.test_failed': 'تعذّر الوصول إلى المزوّد.',
  'sso.check_discovery': 'إعدادات OpenID',
  'sso.check_endpoints': 'عنوانا التفويض والرموز',
  'sso.check_signing_keys': 'مفاتيح التوقيع',
  'sso.f_protocol': 'البروتوكول',
  'sso.protocol_oidc': 'OpenID Connect (OIDC)',
  'sso.protocol_saml': 'SAML 2.0',
  'sso.f_saml_metadata': 'بيانات مزوّد الهوية الوصفية (XML)',
  'sso.f_saml_metadata_hint': 'الصق ملف البيانات الوصفية لمزوّد الهوية (يمكن تصديره من Okta وEntra ID وADFS وGoogle Workspace وOneLogin). يملأ الحقول الثلاثة أدناه، أو اتركه فارغًا وأدخلها يدويًا.',
  'sso.f_saml_metadata_edit_hint': 'اختياري. لصق بيانات جديدة يستبدل معرّف الكيان وعنوان الدخول والشهادة.',
  'sso.f_saml_entity_id': 'معرّف كيان مزوّد الهوية (Issuer)',
  'sso.f_saml_sso_url': 'عنوان الدخول لدى مزوّد الهوية (HTTP-Redirect)',
  'sso.f_saml_cert': 'شهادة التوقيع لمزوّد الهوية (PEM)',
  'sso.f_saml_cert_edit_hint': 'اتركه فارغًا للإبقاء على الشهادة الحالية. عند تبديل الشهادات الصق حتى أربع، واحدة تلو الأخرى.',
  'sso.saml_missing_fields': 'الاسم مطلوب، ومعه إما البيانات الوصفية أو معرّف الكيان وعنوان الدخول والشهادة.',
  'sso.saml_sp_heading': 'أعطِ مزوّد الهوية هذه القيم',
  'sso.saml_sp_entity_id': 'معرّف كيان SP (الجمهور Audience)',
  'sso.saml_acs_url': 'عنوان ACS (Assertion Consumer Service)، عبر HTTP-POST',
  'sso.saml_metadata_url': 'عنوان بيانات SP الوصفية (يمكن لبعض المزوّدين استيراده)',
  'sso.saml_nameid_hint': 'أرسل البريد الإلكتروني كسمة باسم email (أو كـ NameID بصيغة بريد). يجب أن يكون NameID ثابتًا لكل شخص.',
  'sso.saml_cert_label': 'الشهادة',
  'sso.saml_cert_expires': 'تنتهي في',
  'sso.check_certificate': 'شهادة التوقيع',
  'sso.saml_test_caveat': 'يفحص هذا الشهادة وعنوان الدخول المحفوظين لدينا. لا يمكنه التأكد من أن مزوّد الهوية لديه معرّف كياننا وعنوان ACS، أو أنه يرسل سمة البريد. لا يؤكد ذلك إلا تسجيل دخول فعلي.',
  'sso.check_sso_url': 'عنوان الدخول',
  'sso.protocol_ldap': 'Active Directory / LDAP',
  'sso.f_ldap_url_hint': 'ldaps://dc1.acme.local:636 أو ldap://dc1.acme.local:389 مع StartTLS. يُرفض الاتصال دون TLS.',
  'sso.f_ldap_starttls': 'استخدام StartTLS (لعنوان ldap://)',
  'sso.f_ldap_ca': 'شهادة CA (اختياري)',
  'sso.f_ldap_ca_hint': 'بصيغة PEM. عند تحديدها لا يوثق إلا بهذه الجهة لشهادة الدليل. اتركها فارغة لاستخدام الجهات العامة.',
  'sso.f_ldap_ca_edit_hint': 'اتركه فارغًا للإبقاء على شهادة CA الحالية.',
  'sso.ldap_ca_set': 'توجد شهادة CA محفوظة.',
  'sso.ldap_ca_clear': 'إزالة شهادة CA (استخدام الجهات العامة)',
  'sso.f_ldap_bind_dn': 'Bind DN (حساب الخدمة)',
  'sso.f_ldap_bind_password': 'كلمة مرور Bind',
  'sso.f_ldap_search_base': 'قاعدة البحث عن المستخدمين',
  'sso.f_ldap_search_filter': 'مرشّح البحث عن المستخدمين',
  'sso.f_ldap_search_filter_hint': '{{email}} هو العنوان المكتوب عند الدخول، و{{username}} الجزء الذي قبل @. في Active Directory: (userPrincipalName={{email}}) أو (sAMAccountName={{username}}).',
  'sso.f_ldap_email_attr': 'سمة البريد الإلكتروني',
  'sso.f_ldap_name_attr': 'سمة الاسم',
  'sso.f_ldap_group_dn': 'أعضاء هذه المجموعة فقط (اختياري)',
  'sso.f_ldap_group_dn_hint': 'الاسم المميز (DN) الكامل للمجموعة. اتركه فارغًا لقبول كل من يجده البحث.',
  'sso.f_ldap_max_attempts': 'المحاولات الفاشلة قبل القفل',
  'sso.f_ldap_window': 'مدة القفل (بالدقائق)',
  'sso.f_ldap_lockout_hint': 'اضبط المحاولات على أقل من حد القفل في دليلك، والمدة على ما يساوي أو يزيد على "reset account lockout counter after" فيه، ليتوقف هذا الخادم قبل أن يقفل دليلك الحساب.',
  'sso.ldap_missing_fields': 'الاسم وعنوان الخادم وBind DN وكلمة مرور Bind وقاعدة البحث مطلوبة.',
  'sso.ldap_sample_email': 'عنوان بريد للبحث عنه (اختياري)',
  'sso.ldap_test_connection': 'اختبار الاتصال',

  // ---- cloud_app ----
  'cloud_app.test_connection': 'اختبار الاتصال',

  // ---- sso ----
  'sso.ldap_test_caveat': 'يتصل هذا بحساب الخدمة ويبحث. لا يفحص كلمة مرور أحد، فلا يُحتسب ضمن محاولات القفل أبدًا.',
  'sso.ldap_totp_hint': 'لا يفحص الدليل إلا كلمة المرور. اطلب من فريقك تفعيل التحقق بخطوتين من الإعدادات، الحساب: بعد ذلك يطلب الدخول الرمز أيضًا.',
  'sso.f_ldap_bind_password_retarget': 'مطلوبة من جديد عند تغيير عنوان الخادم أو StartTLS أو شهادة CA أو Bind DN.',
  'sso.ldap_sign_in_note': 'يدخل من على النطاقات الموثّقة من صفحة الدخول بكلمة مرور الدليل.',
  'sso.check_ldap_connect': 'اتصال مشفّر',
  'sso.check_ldap_bind': 'اتصال حساب الخدمة',
  'sso.check_ldap_search_base': 'قاعدة البحث',
  'sso.check_ldap_sample_user': 'مستخدم للتجربة',
  'sso.check_ldap_group': 'عضوية المجموعة',
  'sso.check_ldap_timeout': 'الدليل',
  'sso.ldap_code_ldaps_ok': 'LDAPS، وتم التحقق من الشهادة',
  'sso.ldap_code_starttls_ok': 'StartTLS، وتم التحقق من الشهادة',
  'sso.ldap_code_connect_failed': 'تعذّر الاتصال بالخادم.',
  'sso.ldap_code_tls_failed': 'فشل اتصال TLS أو أن الشهادة غير موثوقة. تحقق من شهادة CA واسم المضيف.',
  'sso.ldap_code_starttls_refused': 'رفض الخادم StartTLS.',
  'sso.ldap_code_timeout': 'لم يستجب الخادم في الوقت المحدد.',
  'sso.ldap_code_dns_failed': 'تعذّر العثور على اسم المضيف في DNS.',
  'sso.ldap_code_blocked_address': 'هذا العنوان على شبكة خاصة لا يُسمح لهذا الخادم بالوصول إليها. يمكن لمسؤول السماح به عبر OUTBOUND_ALLOW_HOSTS.',
  'sso.ldap_code_service_bind_failed': 'رُفض Bind DN أو كلمة مروره.',
  'sso.ldap_code_no_bind_password': 'لم تُحدد كلمة مرور Bind.',
  'sso.ldap_code_search_base_missing': 'قاعدة البحث غير موجودة.',
  'sso.ldap_code_search_failed': 'فشل البحث.',
  'sso.ldap_code_directory_error': 'أعاد الدليل خطأ.',
  'sso.ldap_code_config_invalid': 'الإعدادات غير صالحة.',
  'sso.ldap_code_found': 'تم العثور عليه',
  'sso.ldap_code_no_email': 'تم العثور عليه، لكن بلا سمة بريد إلكتروني.',
  'sso.ldap_code_not_found': 'لا يوجد سجل يطابق المرشّح.',
  'sso.ldap_code_ambiguous': 'يطابق المرشّح أكثر من سجل.',
  'sso.ldap_code_bad_sample': 'هذا ليس بريدًا إلكترونيًا.',
  'sso.ldap_code_member': 'عضو في المجموعة',
  'sso.ldap_code_not_member': 'ليس عضوًا في المجموعة',
  'sso.test_caveat': 'يؤكد هذا أن المزوّد متاح ويمكن التحقق من رموزه. لا يمكنه فحص معرّف العميل أو السر أو تسجيل عنوان إعادة التوجيه، فلا يؤكد ذلك إلا تسجيل دخول فعلي.',

  // ---- scim ----
  'scim.title': 'إدارة المستخدمين تلقائيًا (SCIM)',
  'scim.blurb': 'اسمح لمزوّد الهوية لديك (Okta أو Microsoft Entra ID أو غيرهما) بإنشاء الأشخاص وتحديثهم وإزالتهم هنا تلقائيًا، ومنحهم الوصول إلى مساحات العمل حسب مجموعاتهم. يدخل هؤلاء عبر تسجيل الدخول الموحّد، ولا تكون لهم كلمة مرور هنا أبدًا.',
  'scim.needs_sso': 'اضبط أولًا تسجيل الدخول الموحّد مع نطاق موثّق (أعلاه). يدخل المستخدمون المضافون من خلاله، ولا تُضاف إلا العناوين على نطاقاته الموثّقة.',
  'scim.enable': 'تفعيل إدارة المستخدمين تلقائيًا',
  'scim.status_on': 'مفعّلة. يستطيع مزوّد الهوية إضافة الأشخاص برمز نشط.',
  'scim.status_off': 'متوقفة. تُرفض طلبات مزوّد الهوية، ولا يتغير وصول أحد.',
  'scim.base_url': 'عنوان SCIM الأساسي',
  'scim.base_url_hint': 'الصقه لدى مزوّد الهوية كعنوان أساسي لموصّل SCIM (في Okta) أو Tenant URL (في Entra ID).',
  'scim.domains': 'العناوين المسموح بإضافتها',
  'scim.tokens': 'رموز الإضافة التلقائية',
  'scim.token_once': 'انسخ هذا الرمز إلى مزوّد الهوية الآن. لا يظهر إلا مرة واحدة ولا يمكن استرجاعه لاحقًا.',
  'scim.token_created': 'أُنشئ',

  // ---- platform ----
  'platform.cleanup.col_created': 'أُنشئ',

  // ---- migrate ----
  'migrate.created': 'أُنشئ',

  // ---- scim ----
  'scim.token_last_used': 'آخر استخدام',
  'scim.no_tokens': 'لا توجد رموز بعد.',
  'scim.token_name_ph': 'الاسم، مثل Okta',
  'scim.create_token': 'إنشاء رمز',
  'scim.confirm_revoke': 'هل تريد إلغاء هذا الرمز؟ يتوقف مزوّد الهوية عن إضافة المستخدمين حتى تعطيه رمزًا جديدًا.',
  'scim.default_access': 'وصول كل المستخدمين المضافين',
  'scim.default_access_hint': 'اختياري. يحصل كل من يضيفه مزوّد الهوية على هذا الدور، إضافة إلى ما تمنحه مجموعاته.',
  'scim.no_default': 'بلا وصول افتراضي',
  'scim.groups': 'المجموعات والوصول إلى مساحات العمل',
  'scim.groups_hint': 'تظهر المجموعات هنا عندما يرسلها مزوّد الهوية. أعطِ كل مجموعة دورًا في مساحة عمل أو أكثر، فيحصل عليه الشخص عند انضمامه إلى المجموعة ويفقده عند مغادرتها.',
  'scim.members_count': 'الأعضاء: {n}',
  'scim.no_mappings': 'لا يوجد وصول إلى مساحات العمل بعد.',
  'scim.add_mapping': 'منح الوصول',
  'scim.confirm_unmap': 'هل تريد إزالة هذا الوصول؟ يفقده أعضاء المجموعة الآن.',
  'scim.no_groups': 'لا توجد مجموعات بعد. أرسل المجموعات من مزوّد الهوية لإدارة الوصول حسب المجموعة.',
  'scim.users': 'المستخدمون المضافون: {n} (النشطون {active})',
  'scim.no_users': 'لم يُضف أحد بعد.',
  'scim.user_active': 'نشط',
  'scim.user_inactive': 'معطّل',
  'scim.detail_deactivated': 'معطّل',
  'scim.activity': 'آخر نشاط للإضافة التلقائية',
  'scim.no_activity': 'لا يوجد نشاط بعد.',
  'scim.ev_user_create': 'أُضيف شخص',
  'scim.ev_user_update': 'حُدّث شخص',
  'scim.ev_user_delete': 'أُزيل شخص',
  'scim.ev_group_create': 'أُنشئت مجموعة',
  'scim.ev_group_update': 'حُدّثت مجموعة',
  'scim.ev_group_delete': 'أُزيلت مجموعة',
  'scim.ev_token_created': 'أُنشئ رمز',
  'scim.ev_token_revoked': 'أُلغي رمز',
  'scim.ev_mapping_set': 'حُدد وصول مجموعة',
  'scim.ev_mapping_removed': 'أُزيل وصول مجموعة',
  'scim.ev_enabled': 'فُعّلت الإضافة التلقائية',
  'scim.ev_disabled': 'أُوقفت الإضافة التلقائية',
  'scim.ev_failed': 'رُفض: {what}',
  'scim.detail_reactivated': 'أُعيد تفعيله',
  'scim.detail_account_deleted': 'حُذف الحساب',
  'scim.detail_account_disabled': 'عُطّل الحساب',
  'scim.detail_access_removed': 'أُزيل الوصول',

  // ---- admin ----
  'admin.check_now': 'التحقق الآن',
  'admin.checking': 'جارٍ التحقق...',
  'admin.copied': 'تم النسخ!',
  'admin.latest_version': 'أحدث إصدار',
  'admin.manual_update': 'يلزم التحديث يدويًا',
  'admin.manual_update_desc': 'نفّذ هذا الأمر على الخادم:',
  'admin.up_to_date': 'محدَّث',
  'admin.update_available': 'يتوفر تحديث',
  'admin.update_failed': 'فشل التحديث',
  'admin.update_now': 'التحديث الآن',
  'admin.update_success': 'تم التحديث بنجاح',
  'admin.updating': 'جارٍ التحديث...',
  'admin.update_confirm': "هل تريد ترقية هذا الخادم من v{from} إلى v{to}؟\n\nتُنسخ قاعدة البيانات احتياطيًا أولًا. ينقطع اتصال الشاشات ولوحة التحكم نحو دقيقة أثناء إعادة تشغيل الخادم، ويعود إلى الإصدار السابق تلقائيًا إذا لم يعمل الإصدار الجديد.",
  'admin.updater': 'أداة التحديث',
  'admin.updater_ready': 'مثبّتة ({kind})',
  'admin.updater_not_running': 'مثبّتة لكنها لا تعمل',
  'admin.updater_hint': 'ثبّت أداة التحديث لتتم الترقية من هذا الزر: راجع docs/instance-updater.md.',
  'admin.update_rolled_back': 'تم التراجع عن التحديث',
  'admin.update_state_starting': 'بانتظار أداة التحديث...',
  'admin.update_state_backup': 'جارٍ النسخ الاحتياطي لقاعدة البيانات...',
  'admin.update_state_fetch': 'جارٍ تنزيل الإصدار...',
  'admin.update_state_install': 'جارٍ التثبيت...',
  'admin.update_state_restart': 'جارٍ إعادة تشغيل الخادم...',
  'admin.update_state_verify': 'جارٍ فحص الإصدار الجديد...',
  'admin.update_state_players': 'جارٍ تحديث حزم المشغّلات...',
  'admin.update_state_rollback': 'جارٍ التراجع...',
  'admin.promo.title': 'التخفيضات والعروض',
  'admin.promo.desc': 'قدّم خصمًا بنسبة مئوية على خططك لفترة محدودة. يظهر في صفحة الأسعار وصفحة الفوترة، ويُحتسب عند الدفع عبر قسيمة Stripe.',
  'admin.promo.none': 'لا توجد عروض بعد.',
  'admin.promo.new': '+ عرض جديد',
  'admin.promo.name': 'الاسم الداخلي',
  'admin.promo.name_ph': 'مثال: عروض الجمعة البيضاء 2026',
  'admin.promo.headline': 'عنوان الشريط (يراه الزوار)',
  'admin.promo.headline_ph': 'مثال: الجمعة البيضاء: خصم 30% على سنتك الأولى',
  'admin.promo.percent': 'نسبة الخصم',
  'admin.promo.cycles': 'يسري على الفوترة',
  'admin.promo.cycle_both': 'الشهرية والسنوية',
  'admin.promo.cycle_yearly': 'السنوية فقط',
  'admin.promo.cycle_monthly': 'الشهرية فقط',
  'admin.promo.duration': 'مدة الخصم',
  'admin.promo.dur_once': 'الدفعة الأولى فقط',
  'admin.promo.dur_repeating_pick': 'عدد من الأشهر',
  'admin.promo.dur_repeating': 'أول {n} من الأشهر',
  'admin.promo.dur_forever': 'طوال مدة الاشتراك',
  'admin.promo.months': 'الأشهر',
  'admin.promo.ends': 'ينتهي (يتوقف هنا العد التنازلي وStripe معًا)',
  'admin.promo.plans': 'الخطط',
  'admin.promo.all_plans': 'كل الخطط المدفوعة',
  'admin.promo.preview': 'سيدفع العملاء',
  'admin.promo.note': 'عرض واحد في كل مرة. إنهاء العرض مبكرًا يوقفه عن عمليات الدفع الجديدة، ويحتفظ من اشتروا بالفعل بخصمهم.',
  'admin.promo.create': 'إنشاء العرض',
  'admin.promo.created': 'تم إنشاء العرض',
  'admin.promo.off': 'خصم',

  // ---- sv ----
  'sv.panel.power_off': 'مطفأة',

  // ---- admin ----
  'admin.promo.no_end': 'بلا تاريخ انتهاء',
  'admin.promo.ended_at': 'انتهى {at}',
  'admin.promo.confirm_end': 'هل تريد إنهاء هذا العرض الآن؟ ستُحتسب عمليات الدفع الجديدة بالسعر الكامل.',
  'admin.promo.ended': 'انتهى العرض',
  'admin.promo.ended_warn': 'انتهى العرض، لكن تعذّر على Stripe حذف القسيمة: {w}. ستنتهي على أي حال في تاريخ انتهاء العرض.',
  'admin.promo.editing': 'تعديل العرض: {name}',
  'admin.promo.stop_edit': 'إيقاف التعديل',
  'admin.promo.edit_note': 'تغيير نسبة الخصم أو مدته أو تاريخ الانتهاء ينشئ قسيمة Stripe جديدة، ويحتفظ من اشتروا بالفعل بخصمهم.',
  'admin.promo.edit_finished': 'انتهى هذا العرض. يمكنك تصحيح اسمه وعنوانه. شروطه سجل لما عُرض على العملاء، ولتغييرها أعطه تواريخ جديدة ليعمل من جديد.',
  'admin.promo.saved': 'تم حفظ العرض',
  'admin.promo.saved_warn': 'تم حفظ العرض، لكن أبلغ Stripe عن مشكلة في القسيمة: {w}',
  'admin.promo.confirm_delete': 'هل تريد حذف "{name}"؟ يُزال من هذه القائمة نهائيًا.',
  'admin.promo.deleted': 'تم حذف العرض',
  'admin.promo.deleted_warn': 'تم حذف العرض، لكن تعذّر على Stripe حذف قسيمته: {w}. ستنتهي على أي حال في تاريخ انتهاء العرض.',
  'admin.title': 'إدارة المنصة',
  'admin.subtitle': 'أدوات المسؤول الأعلى، ولا يراها غيرك',
  'admin.create_org.button': 'إنشاء مؤسسة',
  'admin.create_org.title': 'إنشاء مؤسسة',
  'admin.create_org.name': 'اسم المؤسسة',

  // ---- org_rename ----
  'org_rename.label': 'اسم المؤسسة',

  // ---- admin ----
  'admin.create_org.placeholder': 'مثال: شركة النخبة',
  'admin.create_org.hint': 'ينشئ المؤسسة وأول مساحة عمل فيها باسمك. أضف مستخدمي العميل بعد ذلك من "إضافة مستخدم".',
  'admin.create_org.success': 'تم إنشاء المؤسسة "{name}"',
  'admin.create_org.err_empty': 'لا يمكن ترك اسم المؤسسة فارغًا',
  'admin.create_org.err_failed': 'تعذّر إنشاء المؤسسة',
  'admin.diag.title': 'تشخيص الخادم',
  'admin.diag.desc': 'ما يفعله هذا الخادم الآن وما كان يفعله. أعداد وأزمنة فقط، دون محتوى القوائم أو الوسائط أو بيانات الدخول.',
  'admin.diag.band': 'حلقة الأحداث',
  'admin.diag.lag_daily': 'حلقة الأحداث حسب اليوم',
  'admin.diag.shape': 'حجم الخادم',
  'admin.diag.no_history': 'لا يوجد سجل بعد.',
  'admin.diag.profile': 'أخذ ملف أداء للمعالج',
  'admin.diag.profiling': 'جارٍ قياس الأداء {seconds} ث…',
  'admin.diag.profiling_note': 'جارٍ أخذ عينات من الخادم أثناء عمله. يستغرق ذلك المدة التي طلبتها، فاترك الصفحة مفتوحة.',
  'admin.diag.profile_done': 'تم التقاط ملف الأداء',
  'admin.diag.top_self': 'أين استُهلك وقت الحلقة',
  'admin.diag.download': 'تنزيل ‎.cpuprofile',
  'admin.diag.sustained_p99': 'p99 المستمر',
  'admin.diag.database': 'قاعدة البيانات',
  'admin.diag.displays': 'الشاشات',
  'admin.diag.col_day': 'اليوم',
  'admin.diag.col_samples': 'العينات',
  'admin.diag.col_avg_p50': 'متوسط p50',
  'admin.diag.col_avg_p99': 'متوسط p99',
  'admin.diag.col_worst': 'الأسوأ',
  'admin.diag.col_not_normal': 'غير طبيعي',
  'admin.diag.plays': 'مرات العرض:',
  'admin.diag.plays_open': 'المفتوحة {n}',

  // ---- servers ----
  'servers.alerts_open': 'المفتوحة {n}',

  // ---- admin ----
  'admin.diag.largest_playlist': 'أكبر بيانات لقائمة تشغيل:',
  'admin.diag.largest_widget': 'أكبر إعدادات لأداة:',
  'admin.diag.workspaces': 'مساحات العمل:',
  'admin.diag.col_table': 'الجدول',
  'admin.diag.col_rows': 'الصفوف',
  'admin.diag.col_self': 'ذاتي',
  'admin.diag.col_function': 'الدالة',
  'admin.diag.col_where': 'الموضع',
  'admin.plugins.title': 'الإضافات',

  // ---- platform ----
  'platform.tab.plugins': 'الإضافات',
  'platform.plugins.title': 'الإضافات',

  // ---- trust ----
  'trust.int.plugins': 'الإضافات',
  'trust.feature.plugins': 'الإضافات',

  // ---- admin ----
  'admin.plugins.desc': 'ضع مجلدًا في DATA_DIR/plugins أو ارفع ملف zip أدناه. تبقى الحزم المرفوعة في الحجر حتى توافق على محتواها نفسه، ولا تعمل أبدًا عند الرفع. يلزم بعدها التفعيل وإعادة التشغيل. متوقفة ما لم يُضبط PLUGINS_ENABLED.',
  'admin.plugins.empty': 'لم تُكتشف إضافات بعد. ارفع ملف zip أو انسخ مجلدًا إلى plugins/ ثم حدّث الصفحة.',
  'admin.plugins.col_id': 'المعرّف',
  'admin.plugins.col_origin': 'المصدر',
  'admin.plugins.col_hash': 'قائمة السماح',
  'admin.plugins.allowlist_title': 'قائمة السماح',
  'admin.plugins.loaded': 'محمّلة',
  'admin.plugins.enabled': 'مفعّلة، أعد التشغيل لتحميلها',
  'admin.plugins.restart': 'يسري التفعيل والتعطيل بعد إعادة التشغيل، ولا يُحمَّل كود إضافة جديد دونها أبدًا. الموافقة لا تعني التفعيل.',
  'admin.plugins.restart_now': 'تم الحفظ. أعد تشغيل الخادم لتحميل هذه الإضافة أو إزالتها من الذاكرة.',
  'admin.plugins.failed': 'تعذّر تحديث الإضافة',
  'admin.plugins.settings_saved': 'تم حفظ الإعدادات، وتسري فورًا دون إعادة تشغيل.',
  'admin.plugins.save_settings': 'حفظ الإعدادات',
  'admin.plugins.upload': 'رفع إضافة بصيغة zip',
  'admin.plugins.upload_cta': 'إرسال للمراجعة',
  'admin.plugins.upload_hint': 'يجب أن يحتوي على plugin.json وindex.js، ودون node_modules أو package.json أو ملفات shell. الحد الأقصى 2 ميجابايت.',
  'admin.plugins.pending_empty': 'لا توجد ملفات إضافات بانتظار المراجعة.',
  'admin.plugins.reject': 'رفض',
  'admin.sso_only.reject': 'رفض',
  'admin.plugins.submitted': 'أُرسلت',
  'admin.plugins.allowlist_empty': 'لا يوجد شيء مثبّت البصمة. تظهر هنا الإضافات المرفوعة الموافق عليها وإضافات المجلد المثبّتة.',
  'admin.plugins.pin': 'تثبيت البصمة',
  'admin.plugins.unpin': 'إلغاء التثبيت',
  'admin.plugins.inspect': 'فحص',
  'admin.plugins.queued': 'أُرسلت للمراجعة. لن تعمل حتى توافق عليها وتفعّلها وتعيد التشغيل.',
  'admin.plugins.approved_ok': 'تمت الموافقة والنسخ إلى DATA_DIR/plugins. فعّلها ثم أعد التشغيل لتحميلها.',
  'admin.plugins.rejected_ok': 'تم الرفض وحذف ملف zip.',
  'admin.plugins.pinned_ok': 'تم تثبيت البصمة. أي تعديل لاحق على القرص يمنع التحميل حتى تثبّتها من جديد.',
  'admin.plugins.approve_confirm': 'هل توافق على هذا المحتوى نفسه؟ سيُنسخ إلى DATA_DIR/plugins وتُثبَّت بصمته، ولن يعمل حتى تفعّله وتعيد التشغيل.',
  'admin.plugins.replace_confirm': 'توجد إضافة مثبّتة بهذا المعرّف. هل تريد استبدالها بملف zip هذا؟ يلزم بعدها التفعيل وإعادة التشغيل.',
  'admin.plugins.unpin_upload_confirm': 'هل تريد إلغاء تثبيت البصمة وحذف النسخة المثبّتة؟ هذه الإضافة مرفوعة، فلن تُعامل كإضافة موثوقة من المجلد.',
  'admin.plugins.in_use_title': 'الإضافة مستخدمة',
  'admin.plugins.in_use_confirm': 'أدوات هذه الإضافة المستخدمة: {widgets}، على الشاشات: {screens}. بعد إعادة التشغيل تبقى أماكنها فارغة حتى تعود الإضافة. هل تريد المتابعة؟',
  'admin.plugins.in_use_go': 'المتابعة على أي حال',
  'admin.plugins.manifest': 'plugin.json',
  'admin.orgs.title': 'المؤسسات',

  // ---- platform ----
  'platform.tab.orgs': 'المؤسسات',
  'platform.orgs.title': 'المؤسسات',
  'platform.overview.orgs': 'المؤسسات',

  // ---- trust ----
  'trust.out.col.orgs': 'المؤسسات',

  // ---- admin ----
  'admin.orgs.desc': 'كل المؤسسات ومساحات عملها. يحذف حذفها كل الأجهزة والمحتوى وقوائم التشغيل والعضويات، ولا يمكن التراجع عنه.',
  'admin.orgs.empty': 'لا توجد مؤسسات بعد.',
  'admin.orgs.workspaces': 'مساحات العمل',
  'admin.orgs.devices': 'الأجهزة',
  'admin.orgs.members': 'الأعضاء',
  'admin.orgs.delete_org': 'حذف المؤسسة',
  'admin.orgs.talk_enable': 'تفعيل التحدث (الاتصال الصوتي والنداء) لهذه المؤسسة',
  'admin.orgs.talk_ice_label': 'خوادم ICE مخصصة (مصفوفة JSON، والفارغ = STUN/TURN الافتراضية للخادم):',
  'admin.orgs.talk_save': 'حفظ إعدادات التحدث',
  'admin.orgs.talk_saved': 'تم حفظ إعدادات التحدث',
  'admin.orgs.talk_save_failed': 'تعذّر حفظ إعدادات التحدث',
  'admin.orgs.stripe_owner': 'يدفعه مالكها',
  'admin.orgs.stripe_org': 'تدفعه المؤسسة',
  'admin.orgs.stripe_delete_anyway': 'هل تريد حذف المؤسسة على أي حال؟ يستمر تحصيل هذه الاشتراكات حتى تلغيها أو تنقلها في Stripe.',
  'admin.orgs.stripe_not_deleted': 'لم تُحذف. ألغِ اشتراكات Stripe أو انقلها أولًا.',
  'admin.orgs.delete_org_title': 'حذف المؤسسة',
  'admin.orgs.delete_org_body': 'يحذف هذا <b>{name}</b> نهائيًا مع كل مساحات عملها وأجهزتها ومحتواها وقوائم تشغيلها وعضوياتها. لا يمكن التراجع عن ذلك.',
  'admin.orgs.delete_ws_title': 'حذف مساحة العمل',
  'admin.orgs.delete_ws_body': 'يحذف هذا مساحة العمل <b>{name}</b> نهائيًا مع كل أجهزتها ومحتواها وقوائم تشغيلها. تبقى المؤسسة. لا يمكن التراجع عن ذلك.',
  'admin.orgs.org_deleted': 'تم حذف المؤسسة "{name}"',
  'admin.orgs.ws_deleted': 'تم حذف مساحة العمل "{name}"',
  'admin.access_denied': 'الوصول مرفوض',
  'admin.access_denied_desc': 'يلزم أن تكون مسؤول المنصة.',
  'admin.sso_only.title': 'طلبات إيقاف إلزام تسجيل الدخول الموحّد',
  'admin.sso_only.desc': 'طلبت مؤسسة إيقاف إلزام مزوّد الهوية لديها. لا يتغير شيء عندها حتى توافق.',
  'admin.sso_only.requested_by': 'بطلب من {who}',
  'admin.sso_only.effect': 'تعيد الموافقة الدخول بكلمة المرور لكل من على نطاقات هذه المؤسسة الموثّقة.',
  'admin.sso_only.approve': 'الموافقة على الإيقاف',
  'admin.sso_only.confirm': "هل تريد إعادة الدخول بكلمة المرور لهذه المؤسسة؟\n\nلن يبقى مزوّد الهوية طريق الدخول الوحيد. لا توافق إلا إذا كنت متأكدًا من صحة الطلب.",
  'admin.sso_only.approved': 'تمت الموافقة، وأُعيد الدخول بكلمة المرور لهذه المؤسسة.',
  'admin.sso_only.rejected': 'تم الرفض. ما زال تسجيل الدخول الموحّد إلزاميًا.',
  'admin.all_users': 'كل المستخدمين',
  'admin.plans': 'خطط الاشتراك',
  'admin.col.accounts': 'الحسابات',

  // ---- platform ----
  'platform.att.col_accounts': 'الحسابات',

  // ---- imp ----
  'imp.server.accounts_title': 'الحسابات',

  // ---- admin ----
  'admin.plan.active': 'ظاهرة في صفحة الأسعار',
  'admin.plan.active_help': 'تبقى الخطة المخفية تعمل للحسابات المشتركة فيها ويمكن تعيينها للمستخدمين من هنا، لكن لا يستطيع العملاء اختيارها.',
  'admin.plan.checkout': 'الدفع',
  'admin.plan.checkout_linked': 'مرتبطة بـ Stripe',
  'admin.plan.checkout_missing': 'بلا سعر في Stripe: لا يمكن شراؤها',
  'admin.plan.checkout_none': 'غير معروضة للبيع',
  'admin.plan.create': 'إنشاء خطة',
  'admin.plan.created': 'تم إنشاء الخطة {name}. تبقى مخفية حتى تُظهرها في صفحة الأسعار.',
  'admin.plan.edit_named': 'تعديل الخطة {name}',
  'admin.plan.err_limit': 'أدخل رقمًا، أو حدد "غير محدود".',
  'admin.plan.features': 'الميزات',

  // ---- billing ----
  'billing.features': 'الميزات',

  // ---- admin ----
  'admin.plan.free_note': 'الخطة المجانية دائمًا بسعر $0 ولا يمكن شراؤها، وإليها تُنقل التجارب المنتهية والاشتراكات المتوقفة.',
  'admin.plan.id': 'معرّف الخطة',
  'admin.plan.id_help': 'أحرف إنجليزية صغيرة أو أرقام أو - أو _. لا يمكن تغييره لاحقًا.',
  'admin.plan.impact': 'الحسابات على هذه الخطة: {accounts}، منها مدفوعة: {subscribers}. تسري الحدود والميزات الجديدة عليها كلها فور الحفظ.',
  'admin.plan.limits': 'الحدود',
  'admin.plan.lower_text': 'تخفّض حدًا لعدد من الحسابات ({count}). يستمر عمل ما تجاوز الحد الجديد، لكن لا يمكن إضافة المزيد حتى تعود الحسابات إلى ما دونه أو ترقّي خطتها.',
  'admin.plan.lower_title': 'هل تريد تخفيض حدود هذه الخطة؟',
  'admin.plan.lower_yes': 'تخفيض الحدود',
  'admin.plan.monthly': 'السعر الشهري',
  'admin.plan.new': 'خطة جديدة',
  'admin.plan.new_title': 'خطة جديدة',
  'admin.plan.no_stripe': 'لم يُضبط Stripe على هذا الخادم، فلا شيء معروض للبيع هنا ولا يمكن فحص الأسعار المرتبطة. الأسعار للعرض فقط.',
  'admin.plan.order': 'الترتيب في صفحة الأسعار',
  'admin.plan.order_help': 'الأرقام الأصغر تظهر أولًا.',
  'admin.plan.pricing': 'التسعير',

  // ---- ai_guide ----
  'ai_guide.pricing': 'التسعير',

  // ---- admin ----
  'admin.plan.pricing_help': 'يُحصَّل عند الدفع سعر Stripe المرتبط هنا، لا الرقم المكتوب. أنشئ السعر في Stripe (منتج الخطة ← Add price)، والصق معرّفه، وأدخل المبلغ نفسه: يُرفض الحفظ إذا اختلفا. اترك معرّف السعر فارغًا فلا يمكن شراء تلك المدة.',
  'admin.plan.priority': 'أولوية في الدعم',
  'admin.plan.remote_control': 'التحكم بالشاشات عن بُعد',
  'admin.plan.remote_url': 'محتوى من روابط خارجية',
  'admin.plan.saved': 'تم حفظ الخطة {name}.',
  'admin.plan.screens_unit': 'شاشات',

  // ---- billing ----
  'billing.devices_lc': 'شاشات',

  // ---- migrate ----
  'migrate.kind.screens': 'شاشات',

  // ---- admin ----
  'admin.plan.stripe_monthly': 'معرّف سعر Stripe (شهري)',
  'admin.plan.stripe_yearly': 'معرّف سعر Stripe (سنوي)',
  'admin.plan.subscribers_keep': 'تحتفظ الحسابات المدفوعة ({count}) بسعر Stripe الذي اشتركت به. يسري السعر الجديد على عمليات الدفع الجديدة فقط.',
  'admin.plan.unlimited': 'غير محدود',
  'admin.unlimited': 'غير محدود',

  // ---- billing ----
  'billing.unlimited': 'غير محدود',

  // ---- admin ----
  'admin.plan.visibility': 'الظهور',
  'admin.plan.yearly': 'السعر السنوي',
  'admin.plan_orphaned': 'حسابات على خطة لم تعد موجودة',
  'admin.branding.title': 'العلامة التجارية الافتراضية',
  'admin.branding.desc': 'الافتراضي على مستوى الخادم. ترثه كل مساحة عمل لم تحدد علامتها الخاصة، وكذلك صفحة الدخول.',
  'admin.branding.brand_name': 'اسم العلامة',
  'admin.branding.primary_color': 'اللون الأساسي',
  'admin.branding.bg_color': 'لون الخلفية',
  'admin.branding.custom_css': 'CSS مخصص',
  'admin.branding.hide_branding': 'إخفاء عبارة "بدعم من"',
  'admin.branding.save': 'حفظ العلامة',
  'admin.branding.saved': 'تم حفظ العلامة التجارية الافتراضية',
  'admin.col.last_login': 'آخر دخول',
  'admin.workspace.unassigned': 'غير معيّن',
  'admin.workspace.multi': 'مساحات العمل: {n}',
  'admin.workspace.platform_all': 'المنصة (الكل)',
  'admin.workspace.manage': 'إدارة',
  'admin.col.devices': 'الأجهزة',
  'admin.col.monthly': 'شهري',

  // ---- billing ----
  'billing.monthly': 'شهري',

  // ---- admin ----
  'admin.col.yearly': 'سنوي',

  // ---- billing ----
  'billing.yearly': 'سنوي',

  // ---- admin ----
  'admin.role.platform_operator': 'مشغّل المنصة',
  'admin.role.platform_admin': 'مسؤول المنصة',
  'admin.role.superadmin': 'المسؤول الأعلى',
  'admin.total_users': 'إجمالي المستخدمين: {n}',
  'admin.version': 'الإصدار',

  // ---- platform ----
  'platform.att.col_version': 'الإصدار',

  // ---- servers ----
  'servers.col.version': 'الإصدار',

  // ---- exp ----
  'exp.r.version': 'الإصدار',

  // ---- admin ----
  'admin.frontend_hash': 'بصمة الواجهة',
  'admin.download_db_backup': 'تنزيل نسخة احتياطية من قاعدة البيانات',
  'admin.db_backup_note': 'هذه قاعدة البيانات فقط، ولا تكفي وحدها لاستعادة التحقق بخطوتين أو الأسرار المحفوظة في لوحة التحكم أو الوسائط. احتفظ أيضًا بمفتاح التشفير (certs/.jwt_secret في مجلد البيانات، أو قيمة JWT_SECRET لديك) وبمجلد uploads، بالسرية نفسها. يحفظ scripts/backup.sh الثلاثة معًا.',
  'admin.server_status': 'حالة الخادم',
  'admin.toast.workspace_updated': 'تم تحديث مساحة العمل',
  'admin.delete_user.title': 'هل تريد حذف هذا المستخدم ومؤسساته؟',
  'admin.delete_user.body': '{email} هو العضو الوحيد في المؤسسات أدناه. حذفه يحذفها نهائيًا أيضًا، مع كل ما فيها من شاشات وقوائم تشغيل ووسائط:',
  'admin.delete_user.org_counts': 'الشاشات {screens}، قوائم التشغيل {playlists}، الوسائط {media}',
  'admin.delete_user.keep_hint': 'للإبقاء على مؤسسة، ألغِ العملية وادعُ شخصًا إليها وانقل ملكيتها إليه أولًا، ثم احذف هذا المستخدم.',
  'admin.delete_user.confirm': 'حذف المستخدم والمؤسسات',
  'admin.delete_user.shared': 'يملك هذا المستخدم مؤسسات فيها أعضاء آخرون ({orgs}). انقل الملكية إلى عضو آخر أولًا.',
  'admin.toast.password_min_8': 'يجب ألا تقل كلمة المرور عن 8 أحرف',

  // ---- platform ----
  'platform.att.nothing_now': 'لم يعد هنا شيء، ربما عولج الأمر بالفعل.',
  'platform.att.sso_why': 'طلبت هذه المؤسسات إيقاف إلزام تسجيل الدخول الموحّد. لا يمكن لأعضائها الدخول بكلمة مرور حتى توافق على الطلب أو ترفضه.',
  'platform.att.plugins_why': 'إضافات بانتظار المراجعة. لا يعمل أي منها حتى توافق عليه.',
  'platform.att.update_why': 'يعمل هذا الخادم بالإصدار {current}، ويتوفر {latest}. يتطلب التحديث إعادة تشغيل، وتجد في صفحة النظام الأمر المناسب لطريقة تثبيت هذا الخادم.',
  'platform.att.orphans_why': 'ترتبط هذه الحسابات بخطة محذوفة، فلا حدود لها ولا ميزات. انقلها إلى خطة موجودة من صفحة المستخدمين.',
  'platform.att.offline_why': 'شاشات مقترنة لم تتصل منذ أكثر من يوم. السبب غالبًا الكهرباء أو الشبكة في الموقع، وأحيانًا تطبيق يحتاج إلى تحديث.',
  'platform.att.stale_why': 'حسابات غير نشطة منذ 180 يومًا بلا شاشات ولا اشتراك: لم تُنذر {a}، في مهلة الإنذار {b}، جاهزة للحذف {c}.',
  'platform.att.col_requested_by': 'مقدّم الطلب',

  // ---- support ----
  'support.col_requested_by': 'مقدّم الطلب',

  // ---- platform ----
  'platform.att.col_submitted_by': 'المرسِل',
  'platform.att.col_missing_plan': 'الخطة المفقودة',
  'platform.att.col_examples': 'أمثلة',

  // ---- ai_guide ----
  'ai_guide.models': 'أمثلة',

  // ---- platform ----
  'platform.att.col_app': 'التطبيق',
  'platform.att.col_last_activity': 'آخر نشاط',
  'platform.att.notice_not_warned': 'لم تُنذر',
  'platform.cleanup.st_not_warned': 'لم تُنذر',
  'platform.att.notice_notice': 'في مهلة الإنذار',
  'platform.att.notice_ready': 'جاهزة للحذف',
  'platform.cleanup.st_ready': 'جاهزة للحذف',
  'platform.att.go_orgs': 'فتح المؤسسات',
  'platform.att.go_plugins': 'مراجعة الإضافات',
  'platform.att.go_system': 'فتح النظام',
  'platform.att.go_billing': 'فتح الخطط والعروض',
  'platform.att.go_cleanup': 'فتح التنظيف',
  'platform.cleanup.notice_period': 'مهلة الإنذار',
  'platform.cleanup.step1': 'حدد الحسابات وأرسل إنذارًا: "سيُحذف حسابك في <date> ما لم تسجّل الدخول".',
  'platform.cleanup.step2': 'تسجيل الدخول يلغيه، وكذلك أي نشاط آخر بعد الإنذار.',
  'platform.cleanup.step3': 'عند انتهاء المهلة تصبح الحسابات التي لم تستجب جاهزة ويمكن حذفها.',
  'platform.cleanup.no_email': 'البريد غير مضبوط على هذا الخادم، فلا يمكن إرسال إنذار. اضبط البريد لاستخدام هذه الخطوة، أو احذف الحسابات الوهمية الواضحة دون إنذار.',
  'platform.cleanup.last_activity': 'آخر نشاط {date}',
  'platform.cleanup.col_holdings': 'مساحات العمل · المحتوى',
  'platform.cleanup.st_notice': 'إنذار حتى {date}',
  'platform.cleanup.pick_not_warned_one': 'واحد لم يُنذر',
  'platform.cleanup.pick_not_warned_other': 'لم تُنذر: {n}',
  'platform.cleanup.pick_notice_one': 'واحد في مهلة الإنذار',
  'platform.cleanup.pick_notice_other': 'في مهلة الإنذار: {n}',
  'platform.cleanup.pick_ready_one': 'واحد جاهز',
  'platform.cleanup.pick_ready_other': 'الجاهزة: {n}',
  'platform.cleanup.warn_selected': 'إرسال إنذار',
  'platform.cleanup.warn_n_one': 'إرسال إنذار إلى حساب واحد',
  'platform.cleanup.warn_n_other': 'إرسال إنذار إلى {n} حساب',
  'platform.cleanup.warn_n_two': 'إرسال إنذار إلى حسابين',
  'platform.cleanup.warn_n_few': 'إرسال إنذار إلى {n} حسابات',
  'platform.cleanup.warn_n_many': 'إرسال إنذار إلى {n} حسابًا',
  'platform.cleanup.warn_title_one': 'هل تريد إرسال إنذار بالحذف إلى حساب واحد؟',
  'platform.cleanup.warn_title_other': 'هل تريد إرسال إنذار بالحذف إلى {n} حساب؟',
  'platform.cleanup.warn_title_two': 'هل تريد إرسال إنذار بالحذف إلى حسابين؟',
  'platform.cleanup.warn_title_few': 'هل تريد إرسال إنذار بالحذف إلى {n} حسابات؟',
  'platform.cleanup.warn_title_many': 'هل تريد إرسال إنذار بالحذف إلى {n} حسابًا؟',
  'platform.cleanup.warn_body_one': 'تصل إلى كل حساب رسالة بأنه سيُحذف خلال يوم واحد ما لم يسجّل صاحبه الدخول.',
  'platform.cleanup.warn_body_other': 'تصل إلى كل حساب رسالة بأنه سيُحذف خلال {n} يوم ما لم يسجّل صاحبه الدخول. لا يُحذف شيء الآن.',
  'platform.cleanup.warn_body_two': 'تصل إلى كل حساب رسالة بأنه سيُحذف خلال يومين ما لم يسجّل صاحبه الدخول. لا يُحذف شيء الآن.',
  'platform.cleanup.warn_body_few': 'تصل إلى كل حساب رسالة بأنه سيُحذف خلال {n} أيام ما لم يسجّل صاحبه الدخول. لا يُحذف شيء الآن.',
  'platform.cleanup.warn_body_many': 'تصل إلى كل حساب رسالة بأنه سيُحذف خلال {n} يومًا ما لم يسجّل صاحبه الدخول. لا يُحذف شيء الآن.',
  'platform.cleanup.warned_done_one': 'تم إرسال الإنذار إلى حساب واحد',
  'platform.cleanup.warned_done_other': 'تم إرسال الإنذار إلى {n} حساب',
  'platform.cleanup.warned_done_two': 'تم إرسال الإنذار إلى حسابين',
  'platform.cleanup.warned_done_few': 'تم إرسال الإنذار إلى {n} حسابات',
  'platform.cleanup.warned_done_many': 'تم إرسال الإنذار إلى {n} حسابًا',
  'platform.cleanup.skip_notice': 'الحذف دون إنذار (للحسابات التجريبية أو الوهمية الواضحة)',
  'platform.cleanup.delete_n_now_one': 'حذف حساب واحد الآن',
  'platform.cleanup.delete_n_now_other': 'حذف {n} حساب الآن',
  'platform.cleanup.delete_n_now_two': 'حذف حسابين الآن',
  'platform.cleanup.delete_n_now_few': 'حذف {n} حسابات الآن',
  'platform.cleanup.delete_n_now_many': 'حذف {n} حسابًا الآن',
  'platform.cleanup.confirm_body_now': 'لم تُنذر هذه الحسابات. تُحذف الآن نهائيًا مع مؤسساتها وملفاتها المرفوعة. لا تستخدم هذا إلا للحسابات الوهمية الواضحة.',
  'platform.tab.cleanup': 'التنظيف',
  'platform.cleanup.title': 'التنظيف',
  'platform.orgs.search': 'البحث في المؤسسات أو المالكين أو مساحات العمل…',
  'platform.orgs.showing': 'يظهر {n} من {total}',
  'platform.users.showing': 'يظهر {n} من {total}',
  'platform.overview.trialing_one': 'واحد في فترة التجربة',
  'platform.overview.trialing_other': 'في فترة التجربة: {n}',
  'platform.overview.health': 'النشاط والحالة',
  'platform.overview.new_7d': 'التسجيلات الجديدة هذا الأسبوع',
  'platform.overview.inactive_30d': 'لم يسجّلوا الدخول منذ 30 يومًا أو أكثر',
  'platform.overview.never_signed_in_one': 'واحد لم يسجّل الدخول قط',
  'platform.overview.never_signed_in_other': 'لم يسجّلوا الدخول قط: {n}',
  'platform.overview.no_screens': 'حسابات بلا شاشات مقترنة',
  'platform.overview.orgs_no_screens_one': 'مؤسسة واحدة بلا شاشات',
  'platform.overview.orgs_no_screens_other': '{n} مؤسسة بلا شاشات',
  'platform.overview.orgs_no_screens_two': 'مؤسستان بلا شاشات',
  'platform.overview.orgs_no_screens_few': '{n} مؤسسات بلا شاشات',
  'platform.overview.offline_24h': 'شاشات غير متصلة منذ 24 ساعة أو أكثر',
  'platform.overview.trials_ending': 'تجارب تنتهي خلال 7 أيام',
  'platform.overview.unverified': 'عناوين بريد غير مؤكدة',
  'platform.overview.storage': 'المساحة المستخدمة',
  'platform.overview.stale': 'حسابات خاملة',
  'platform.overview.stale_sub': 'غير نشطة منذ 180 يومًا، بلا شاشات ولا اشتراك',
  'platform.overview.att_stale_one': 'حساب خامل واحد يمكن تنظيفه',
  'platform.overview.att_stale_other': '{n} حساب خامل يمكن تنظيفه',
  'platform.overview.att_stale_two': 'حسابان خاملان يمكن تنظيفهما',
  'platform.overview.att_stale_few': '{n} حسابات خاملة يمكن تنظيفها',
  'platform.overview.att_stale_many': '{n} حسابًا خاملًا يمكن تنظيفه',
  'platform.overview.att_offline_one': 'شاشة واحدة غير متصلة منذ أكثر من يوم',
  'platform.overview.att_offline_other': '{n} شاشة غير متصلة منذ أكثر من يوم',
  'platform.overview.att_offline_two': 'شاشتان غير متصلتين منذ أكثر من يوم',
  'platform.overview.att_offline_few': '{n} شاشات غير متصلة منذ أكثر من يوم',
  'platform.cleanup.subtitle': 'اعثر على الحسابات المهجورة التي لا شاشات لها ولا تدفع شيئًا، وأزلها.',
  'platform.cleanup.rules_title': 'ما الذي يُعد خاملًا',
  'platform.cleanup.inactive_for': 'غير نشط منذ',
  'platform.cleanup.days_one': 'يوم واحد',
  'platform.cleanup.days_other': '{n} يوم',
  'platform.cleanup.days_two': 'يومان',
  'platform.cleanup.days_few': '{n} أيام',
  'platform.cleanup.days_many': '{n} يومًا',
  'platform.cleanup.rule_login_one': 'بلا نشاط ليوم واحد: لا دخول ولا استخدام للـ API ولا إجراء في لوحة التحكم (تُحسب الحسابات التي لم تُستخدم من تاريخ التسجيل)',
  'platform.cleanup.rule_login_other': 'بلا نشاط لمدة {n} يوم: لا دخول ولا استخدام للـ API ولا إجراء في لوحة التحكم (تُحسب الحسابات التي لم تُستخدم من تاريخ التسجيل)',
  'platform.cleanup.rule_login_two': 'بلا نشاط لمدة يومين: لا دخول ولا استخدام للـ API ولا إجراء في لوحة التحكم (تُحسب الحسابات التي لم تُستخدم من تاريخ التسجيل)',
  'platform.cleanup.rule_login_few': 'بلا نشاط لمدة {n} أيام: لا دخول ولا استخدام للـ API ولا إجراء في لوحة التحكم (تُحسب الحسابات التي لم تُستخدم من تاريخ التسجيل)',
  'platform.cleanup.rule_login_many': 'بلا نشاط لمدة {n} يومًا: لا دخول ولا استخدام للـ API ولا إجراء في لوحة التحكم (تُحسب الحسابات التي لم تُستخدم من تاريخ التسجيل)',
  'platform.cleanup.rule_screens': 'بلا شاشات مقترنة في أي مكان',
  'platform.cleanup.rule_paying': 'لا يدفع وليس في فترة تجربة',
  'platform.cleanup.rule_shared': 'لا يشارك أحدًا مؤسسة أو مساحة عمل',
  'platform.cleanup.rule_staff': 'حساب عميل، وليس من فريق المنصة أبدًا',
  'platform.cleanup.found_one': 'حساب خامل واحد',
  'platform.cleanup.found_other': '{n} حساب خامل',
  'platform.cleanup.found_two': 'حسابان خاملان',
  'platform.cleanup.found_few': '{n} حسابات خاملة',
  'platform.cleanup.found_many': '{n} حسابًا خاملًا',
  'platform.cleanup.reclaim': '· ملفات مرفوعة بحجم {size}',
  'platform.cleanup.delete_selected': 'حذف المحدد',
  'platform.cleanup.delete_n_one': 'حذف حساب واحد',
  'platform.cleanup.delete_n_other': 'حذف {n} حساب',
  'platform.cleanup.delete_n_two': 'حذف حسابين',
  'platform.cleanup.delete_n_few': 'حذف {n} حسابات',
  'platform.cleanup.delete_n_many': 'حذف {n} حسابًا',
  'platform.cleanup.select': 'تحديد {email}',
  'platform.cleanup.col_last_login': 'آخر دخول',
  'platform.cleanup.col_workspaces': 'مساحات العمل',

  // ---- bi ----
  'bi.check_workspaces': 'مساحات العمل',

  // ---- imp ----
  'imp.check.workspaces': 'مساحات العمل',

  // ---- platform ----
  'platform.cleanup.none': 'لا شيء للتنظيف. كل حساب إما دخل حديثًا أو له شاشة أو يدفع أو يشارك مؤسسته.',
  'platform.cleanup.note': 'يزيل الحذف الحساب والمؤسسات التي يملكها وحده بكل ما فيها وملفاته المرفوعة. لا يمكن التراجع عنه، فصدّر القائمة وخذ نسخة احتياطية أولًا. يُفحص كل حساب من جديد في كل خطوة، ويتم تخطي ما أصبح نشطًا.',
  'platform.cleanup.confirm_title_one': 'هل تريد حذف حساب خامل واحد؟',
  'platform.cleanup.confirm_title_other': 'هل تريد حذف {n} حساب خامل؟',
  'platform.cleanup.confirm_title_two': 'هل تريد حذف حسابين خاملين؟',
  'platform.cleanup.confirm_title_few': 'هل تريد حذف {n} حسابات خاملة؟',
  'platform.cleanup.confirm_title_many': 'هل تريد حذف {n} حسابًا خاملًا؟',
  'platform.cleanup.confirm_body': 'يحذف هذا الحسابات المحددة ومؤسساتها وملفاتها المرفوعة نهائيًا. لا يمكن التراجع عنه.',
  'platform.cleanup.done_one': 'تم حذف حساب واحد',
  'platform.cleanup.done_other': 'تم حذف {n} حساب',
  'platform.cleanup.done_two': 'تم حذف حسابين',
  'platform.cleanup.done_few': 'تم حذف {n} حسابات',
  'platform.cleanup.done_many': 'تم حذف {n} حسابًا',
  'platform.cleanup.freed': 'الملفات المحذوفة {n}، والمساحة المحرّرة {size}',
  'platform.cleanup.skipped_one': 'تم تخطي واحد:',
  'platform.cleanup.skipped_other': 'تم تخطي {n}:',
  'platform.tab.traffic': 'حركة البيانات',
  'platform.traffic.title': 'حركة البيانات',
  'platform.traffic.subtitle': 'البيانات التي أرسلها هذا الخادم حسب النوع ومساحة العمل والشاشة، إلى جانب إجمالي بطاقة الشبكة نفسها.',
  'platform.traffic.range': 'آخر {n} من الأيام',

  // ---- trust ----
  'trust.out.last_days': 'آخر {n} من الأيام',

  // ---- platform ----
  'platform.traffic.served': 'أرسله ScreenTinker',
  'platform.traffic.requests': 'الطلبات: {n}',
  'platform.traffic.host_out': 'الصادر من شبكة الخادم',
  'platform.traffic.host_in': 'الوارد {n}',
  'platform.traffic.host_na': 'غير متاح على هذا النظام',
  'platform.traffic.other': 'بيانات أخرى',
  'platform.traffic.other_hint': 'بيانات صادرة لم يرسلها خادم الويب: الفيديو المباشر والنسخ الاحتياطي والتحديثات.',
  'platform.traffic.month_of': '{used} من {quota}',
  'platform.traffic.no_quota': 'اضبط TRAFFIC_MONTHLY_QUOTA_GB للمقارنة بخطتك.',
  'platform.traffic.over_time': 'عبر الزمن',
  'platform.traffic.chart': 'حركة البيانات عبر الزمن',
  'platform.traffic.legend': 'الأزرق: ما أرسله ScreenTinker. الرمادي: كل ما أرسله الخادم.',
  'platform.traffic.empty': 'لم تُسجَّل بيانات بعد. يبدأ العد من الآن.',
  'platform.traffic.by_category': 'حسب النوع',
  'platform.traffic.top_workspaces': 'أكثر مساحات العمل',
  'platform.traffic.top_screens': 'أكثر الشاشات',
  'platform.traffic.top_screens_hint': 'في اليوم: يُحسب اليوم من منتصف الليل بتوقيت UTC.',
  'platform.traffic.col_share': 'النسبة',
  'platform.traffic.col_requests': 'الطلبات',

  // ---- trust ----
  'trust.out.col.requests': 'الطلبات',

  // ---- platform ----
  'platform.traffic.nodes': 'الإجمالي عبر {n} من الخوادم.',
  'platform.traffic.cat.content': 'ملفات الوسائط',
  'platform.traffic.cat.embedded': 'إطارات الشاشات المضمّنة',
  'platform.traffic.cat.raster': 'الإطارات المرسومة (Roku وغيره)',
  'platform.traffic.cat.ota': 'تنزيلات المشغّل والبرامج الثابتة',
  'platform.traffic.cat.player': 'ملفات تطبيق المشغّل',
  'platform.traffic.cat.api': 'API',
  'platform.traffic.cat.socket': 'الاتصالات المباشرة',
  'platform.traffic.cat.web': 'لوحة التحكم والموقع',
  'platform.nav_label': 'أقسام المنصة',
  'platform.tab.overview': 'نظرة عامة',
  'platform.tab.users': 'المستخدمون',
  'platform.users.title': 'المستخدمون',
  'platform.overview.users': 'المستخدمون',
  'platform.tab.billing': 'الخطط والعروض',
  'platform.billing.title': 'الخطط والعروض',
  'platform.tab.branding': 'العلامة التجارية',
  'platform.branding.title': 'العلامة التجارية',
  'platform.overview.subtitle': 'كل ما على هذا الخادم، عبر كل المؤسسات.',
  'platform.users.subtitle': 'كل حساب على هذا الخادم: الأدوار والخطط والوصول إلى مساحات العمل.',
  'platform.orgs.subtitle': 'مؤسسات العملاء ومساحات عملها والطلبات التي تنتظرك.',
  'platform.billing.subtitle': 'ما تشمله كل خطة ومن يستخدمها وأي عرض جارٍ.',
  'platform.branding.subtitle': 'الاسم والشعار والألوان التي يعرضها هذا الخادم افتراضيًا.',
  'platform.system.subtitle': 'الإصدار والتحديثات والتشخيص وأدوات تتبع الأخطاء.',
  'platform.plugins.subtitle': 'الإضافات المثبّتة، وما ينتظر المراجعة، وقائمة السماح.',
  'platform.plugins.off': 'الإضافات متوقفة على هذا الخادم. اضبط PLUGINS_ENABLED=true وأعد التشغيل لإدارتها هنا.',
  'platform.users.search': 'البحث بالاسم أو البريد أو مساحة العمل…',
  'platform.users.role_filter': 'التصفية حسب الدور',
  'platform.users.role_all': 'كل الأدوار',
  'platform.users.role_platform': 'فريق المنصة',
  'platform.users.role_user': 'العملاء',

  // ---- servers ----
  'servers.customers': 'العملاء',

  // ---- platform ----
  'platform.system.status_endpoint': 'نقطة الحالة',
  'platform.system.player_debug': 'تقارير تتبع أخطاء المشغّل',
  'platform.system.player_debug_desc': 'تقارير تشخيص أرسلتها المشغّلات من مواقعها، حسب الجهاز والمنصة.',
  'platform.system.player_debug_open': 'فتح تتبع أخطاء المشغّل',
  'platform.overview.users_sub_one': 'واحد من فريق المنصة',
  'platform.overview.users_sub_other': 'من فريق المنصة: {n}',
  'platform.overview.workspaces_one': 'مساحة عمل واحدة',
  'platform.overview.workspaces_other': '{n} مساحة عمل',
  'platform.overview.workspaces_two': 'مساحتا عمل',
  'platform.overview.workspaces_few': '{n} مساحات عمل',
  'platform.overview.online': 'المتصل الآن: {n}',
  'platform.overview.paying': 'الحسابات المدفوعة',
  'platform.overview.trialing': 'في فترة التجربة: {n}',
  'platform.overview.attention': 'يحتاج إلى انتباهك',
  'platform.overview.all_clear': 'لا شيء ينتظرك.',
  'platform.overview.att_sso_one': 'مؤسسة واحدة تطلب إيقاف إلزام تسجيل الدخول الموحّد',
  'platform.overview.att_sso_other': '{n} مؤسسة تطلب إيقاف إلزام تسجيل الدخول الموحّد',
  'platform.overview.att_sso_two': 'مؤسستان تطلبان إيقاف إلزام تسجيل الدخول الموحّد',
  'platform.overview.att_sso_few': '{n} مؤسسات تطلب إيقاف إلزام تسجيل الدخول الموحّد',
  'platform.overview.att_plugins_one': 'إضافة واحدة بانتظار المراجعة',
  'platform.overview.att_plugins_other': '{n} إضافة بانتظار المراجعة',
  'platform.overview.att_plugins_two': 'إضافتان بانتظار المراجعة',
  'platform.overview.att_plugins_few': '{n} إضافات بانتظار المراجعة',
  'platform.overview.att_update': 'يتوفر الإصدار {v}',
  'platform.overview.att_orphans_one': 'حساب واحد على خطة لم تعد موجودة',
  'platform.overview.att_orphans_other': '{n} حساب على خطة لم تعد موجودة',
  'platform.overview.att_orphans_two': 'حسابان على خطة لم تعد موجودة',
  'platform.overview.att_orphans_few': '{n} حسابات على خطة لم تعد موجودة',
  'platform.overview.att_orphans_many': '{n} حسابًا على خطة لم تعد موجودة',
  'platform.overview.version': 'الإصدار الحالي {v}',
  'platform.feedback.title': 'آراء المستخدمين',
  'platform.feedback.sub': 'التقييمات والتعليقات خلال آخر {days} من الأيام، مع ما فعله كل حساب.',
  'platform.feedback.none': 'لا توجد آراء في هذه الفترة بعد.',
  'platform.feedback.total_one': 'إجابة واحدة · المتوسط {avg}',
  'platform.feedback.total_other': '{n} إجابة · المتوسط {avg}',
  'platform.feedback.total_two': 'إجابتان · المتوسط {avg}',
  'platform.feedback.total_few': '{n} إجابات · المتوسط {avg}',
  'platform.feedback.csv': 'تنزيل CSV (90 يومًا)',
  'platform.feedback.reasons': 'أبرز الأسباب',
  'platform.feedback.trigger.first_pair': 'أول شاشة',
  'platform.feedback.trigger.trial_day7': 'اليوم السابع من التجربة',
  'platform.feedback.trigger.trial_ended': 'انتهت التجربة',
  'platform.feedback.trigger.paid': 'دفع',
  'platform.funnel.step.checkout_complete': 'دفع',
  'platform.funnel.col.paid': 'الدفع',
  'platform.feedback.trigger.general': 'أرسل رأيه',
  'platform.funnel.title': 'من التجربة إلى الدفع',
  'platform.funnel.sub': 'الحسابات المسجّلة خلال آخر {days} من الأيام، وإلى أين وصلت.',
  'platform.funnel.limit_hits': 'حدود الخطط التي تم بلوغها:',
  'platform.funnel.step.signup': 'سجّل',
  'platform.funnel.col.signups': 'التسجيلات',
  'platform.funnel.step.onboarding_completed': 'أكمل الدليل',
  'platform.funnel.step.first_pair': 'ربط شاشة',
  'platform.funnel.col.paired': 'ربط شاشة',
  'platform.funnel.step.first_publish': 'وضع محتوى عليها',
  'platform.funnel.step.limit_hit': 'بلغ حد الخطة',
  'platform.funnel.step.upgrade_prompt_clicked': 'ضغط على دعوة للترقية',
  'platform.funnel.step.billing_view': 'فتح صفحة الاشتراك',
  'platform.funnel.step.checkout_start': 'بدأ الدفع',
  'platform.funnel.col.checkout': 'بدء الدفع',
  'platform.funnel.sources_title': 'من أين جاءت التسجيلات',
  'platform.funnel.sources_sub': 'الحسابات نفسها حسب الموقع الذي أرسلها أول مرة (المُحيل أو وسم UTM). "مباشر" تعني بلا مُحيل ولا وسم، ويشمل ذلك كثيرًا من مساعدي الذكاء الاصطناعي والتطبيقات. "غير معروف" تعني التسجيل قبل بدء تسجيل هذه البيانات أو عبر تسجيل الدخول الموحّد.',
  'platform.funnel.sources_first': 'أول مصدر',
  'platform.funnel.sources_last': 'آخر مصدر',
  'platform.funnel.sources_journey': 'أول صفحة',
  'platform.funnel.col.journey': 'أول صفحة',
  'platform.funnel.journey.calculator': 'حاسبة التكلفة',
  'platform.funnel.journey.migration': 'الانتقال والمقارنات',
  'platform.funnel.journey.enterprise': 'المؤسسات والأسعار',
  'platform.funnel.journey.deployment_choice': 'السحابة أو الاستضافة الذاتية',
  'platform.funnel.journey.other': 'صفحات أخرى',
  'platform.tab.rollouts': 'طرح إصدارات المشغّل',
  'platform.rollouts.title': 'طرح إصدارات المشغّل',
  'platform.rollouts.subtitle': 'تصل إصدارات المشغّل الجديدة إلى الشاشات على دفعات، وتتوقف تلقائيًا إذا ساء الأداء',
  'platform.rollouts.desc': 'يصل إصدار جديد من مشغّل Android أو Pi أو Windows إلى 10% من شاشات تلك المنصة، ثم 50%، ثم الجميع، وتنتظر كل دفعة حتى تبدو الشاشات المحدّثة سليمة. إذا تعطلت الشاشات المحدّثة أو انقطعت أكثر من غيرها، يتوقف الطرح تلقائيًا وتصلك رسالة. تعود شاشات Pi وWindows التي حصلت على إصدار موقوف إلى الإصدار السابق. لا يمكن لـ Android العودة إلى إصدار أقدم، فيمنع الإيقاف الانتشار فقط ويكون الحل بإصدار أحدث. الشاشات على قناة بيتا والتحديث الإجباري يتخطيان الدفعات.',
  'platform.rollouts.disabled': 'الدفعات متوقفة على هذا الخادم (OTA_STAGED_ROLLOUT=off): يُعرض الإصدار الجديد على كل الشاشات دفعة واحدة.',
  'platform.rollouts.empty': 'لم يُطرح أي إصدار مشغّل منذ توفر هذه الميزة.',
  'platform.rollouts.col.player': 'المشغّل',
  'platform.rollouts.col.health': 'الشاشات المحدّثة',
  'platform.rollouts.family.android': 'Android',
  'platform.rollouts.family.pi': 'Raspberry Pi',
  'platform.rollouts.family.win': 'Windows',
  'platform.rollouts.started': 'بدأ {when}',

  // ---- exp ----
  'exp.started_at': 'بدأ {when}',

  // ---- platform ----
  'platform.rollouts.status.rolling': 'قيد الطرح ({pct}%)',
  'platform.rollouts.status.paused': 'متوقف مؤقتًا عند {pct}%',
  'platform.rollouts.status.halted': 'موقوف',
  'platform.rollouts.status.complete': 'للجميع',
  'platform.rollouts.status.superseded': 'حل محله إصدار أحدث',
  'platform.rollouts.health': 'المحدّثة {updated}، غير السليمة {bad}، من إجمالي {size} من الشاشات',
  'platform.rollouts.android_note': 'تبقى شاشات Android المحدّثة على هذا الإصدار. جهّز إصدارًا أحدث لحل المشكلة.',
  'platform.rollouts.rolled_back': 'تُعاد الشاشات المحدّثة إلى {v}.',
  'platform.rollouts.no_prev': 'لم تُحفظ حزمة أقدم، فتبقى الشاشات المحدّثة على هذا الإصدار.',
  'platform.rollouts.act.release': 'الطرح للجميع',
  'platform.rollouts.act.halt': 'إيقاف',
  'platform.rollouts.act.clear': 'إلغاء الإيقاف',
  'platform.rollouts.confirm.halt': 'هل تريد إيقاف {v}؟ لن يُعرض على أي شاشة أخرى، وتعود شاشات Pi وWindows التي تعمل به إلى الإصدار السابق.',
  'platform.rollouts.confirm.release': 'هل تريد عرض {v} على كل الشاشات الآن وتخطي الدفعات المتبقية؟',
  'platform.host.title': 'هذا الخادم',

  // ---- servers ----
  'servers.connect.this_server': 'هذا الخادم',

  // ---- trust ----
  'trust.out.scope.loopback': 'هذا الخادم',

  // ---- onvif ----
  'onvif.via_server': 'هذا الخادم',

  // ---- platform ----
  'platform.host.disk': 'القرص',

  // ---- sitecache ----
  'sitecache.disk': 'القرص',

  // ---- platform ----
  'platform.host.disk_uploads': 'القرص (الملفات المرفوعة)',
  'platform.host.pct_used': 'المستخدم {n}%',
  'platform.host.pct_busy': 'الانشغال {n}%',
  'platform.host.disk_free': 'المتاح {free} من {total}',
  'platform.host.cores_one': 'نواة واحدة',
  'platform.host.cores_other': '{n} نواة',
  'platform.host.cores_two': 'نواتان',
  'platform.host.cores_few': '{n} أنوية',
  'platform.host.load': 'الحمل {l}',
  'platform.host.mem_used': 'المستخدم {used} من {total}',
  'platform.host.mem_app': 'ScreenTinker ‏{n}',
  'platform.host.foot': 'قاعدة البيانات {db} · ScreenTinker يعمل منذ {up} · الجهاز يعمل منذ {host}',
  'platform.host.uptime_d': '{d} ي {h} س',
  'platform.host.uptime_h': '{h} س {m} د',
  'platform.host.uptime_m': '{m} د',
  'platform.host.warn_disk': 'القرص شبه ممتلئ: بقي {free}.',
  'platform.host.warn_mem': 'الذاكرة منخفضة: المتاح {free}.',
  'platform.host.att_why': 'القرص أو الذاكرة على الجهاز الذي يشغّل ScreenTinker على وشك النفاد (راجع "هذا الخادم" أعلاه). أخلِ بعض المساحة، أو انقل الملفات المرفوعة إلى قرص أكبر (UPLOADS_DIR) أو إلى تخزين مثل S3.',
  'platform.tab.privacy': 'البيانات والخصوصية',

  // ---- trust ----
  'trust.platform.title': 'البيانات والخصوصية',
  'trust.title': 'البيانات والخصوصية',
  'trust.settings_link': 'البيانات والخصوصية',

  // ---- platform ----
  'platform.tvsafe.title': 'نسخ فيديو مناسبة للتلفزيونات',
  'platform.tvsafe.desc': 'لا تستطيع بعض الشاشات تشغيل الفيديو كما هو: تلفزيونات Samsung Tizen لا تشغّل الفيديو الطولي، وبعض مشغّلات سطح المكتب الأصلية لا تشغّل فيديو H.264 داخل شريحة. ينشئ هذا الخادم نسخة يمكنها تشغيلها، للفيديوهات التي تعرضها تلك الشاشات فعلًا فقط. تحدّ هذه الإعدادات من استهلاك المعالج لذلك.',
  'platform.tvsafe.enabled': 'إنشاء نسخ فيديو للشاشات التي تحتاجها',
  'platform.tvsafe.window': 'بين هذه الساعات فقط (مثل 22-6)',
  'platform.tvsafe.window_hint': 'بتوقيت الخادم. اتركه فارغًا للسماح في أي وقت.',
  'platform.tvsafe.concurrency': 'عدد النسخ التي تُنشأ في الوقت نفسه',
  'platform.tvsafe.max_cpu': 'التوقف مؤقتًا عندما يتجاوز استخدام المعالج (%)',
  'platform.tvsafe.max_cpu_hint': 'لنسخ الفيديو فقط. لا يحدّ هذا الإعداد من تحويل الصور إلى فيديو.',
  'platform.tvsafe.minutes': 'الحصة الشهرية لكل مؤسسة (دقائق فيديو، 0 = بلا حد)',
  'platform.tvsafe.env_hint': 'تأتي القيم الافتراضية من متغيرات البيئة VIDEO_VARIANTS_*، والأولوية للقيمة المحفوظة هنا.',
  'platform.image_as_video.desc': 'تُحوَّل الصور الكبيرة المعروضة بملء الشاشة على مشغّلات Android إلى فيديو قصير لتظهر بدقتها الكاملة.',
  'platform.image_as_video.none_failed': 'لم يفشل تحويل أي صورة.',
  'platform.image_as_video.failed_one': 'تعذّر تحويل صورة واحدة إلى فيديو.',
  'platform.image_as_video.failed_other': 'تعذّر تحويل {n} صورة إلى فيديو.',
  'platform.image_as_video.failed_two': 'تعذّر تحويل صورتين إلى فيديو.',
  'platform.image_as_video.failed_few': 'تعذّر تحويل {n} صور إلى فيديو.',
  'platform.image_as_video.failed_hint': 'لا تُعاد التحويلات الفاشلة تلقائيًا. بعد حل السبب (كزيادة ذاكرة الخادم) أعدها إلى قائمة الانتظار.',
  'platform.image_as_video.retry': 'إعادة محاولة الكل',
  'platform.image_as_video.requeued_one': 'أُضيفت صورة واحدة إلى قائمة التحويل',
  'platform.image_as_video.requeued_other': 'أُضيفت {n} صورة إلى قائمة التحويل',
  'platform.image_as_video.requeued_two': 'أُضيفت صورتان إلى قائمة التحويل',
  'platform.image_as_video.requeued_few': 'أُضيفت {n} صور إلى قائمة التحويل',
  'platform.host.tv': 'نسخ التلفزيون',
  'platform.host.tv_idle': 'خامل',
  'platform.host.tv_now': 'الآن: {name} ({secs} ث)',
  'platform.host.tv_wait_cpu': 'متوقف مؤقتًا: الخادم مشغول',
  'platform.host.tv_wait_window': 'بانتظار الفترة المسموح بها',
  'platform.host.tv_wait_ffmpeg': '‏ffmpeg غير مثبّت',
  'platform.host.tv_wait_disabled': 'متوقف',

  // ---- sitecache ----
  'sitecache.status_off': 'متوقف',

  // ---- platform ----
  'platform.status_debug.label': 'إظهار مقاييس التتبع في ‎/api/status',
  'platform.status_debug.hint': 'يضيف عدادات داخلية (الحدود والتنظيف وتحديثات OTA) إلى نقطة الحالة العامة. متوقف افتراضيًا.',
  'platform.status_debug.enabled': 'تم تفعيل مقاييس التتبع',
  'platform.status_debug.disabled': 'تم إيقاف مقاييس التتبع',
  'platform.load_failed': 'تعذّر التحميل',

  // ---- billing ----
  'billing.failed_to_load': 'تعذّر التحميل',

  // ---- platform ----
  'platform.load_orgs_failed': 'تعذّر تحميل المؤسسات',
  'platform.load_diagnostics_failed': 'تعذّر تحميل التشخيص',
  'platform.profile_failed': 'فشل قياس الأداء',
  'platform.open_registration.title': 'يمكن لأي شخص يصل إلى هذا الخادم إنشاء حساب',
  'platform.open_registration.body': 'التسجيل مفتوح: من يفتح هذا العنوان يحصل على حساب ومساحة عمل خاصة به. أما من تدعوهم أو تضيفهم بنفسك فيمكنهم الدخول دائمًا.',
  'platform.open_registration.how': 'للسماح للمدعوين والمضافين فقط، اضبط هذا في بيئة الخادم وأعد تشغيله:',

  // ---- servers ----
  'servers.disconnected': 'تم قطع الاتصال.',
  'servers.disconnect_confirm': "هل تريد قطع الاتصال بهذا الخادم؟\n\nيتوقف عن إرسال التقارير إلى هنا وعن خدمته من هنا. تبقى مساحات العمل المنسوخة للقراءة فقط دون تحديث، وتُحذف ملفات الوسائط المخزّنة مؤقتًا له، وتواصل الشاشات المتصلة عرض ما لديها دون قبول شاشات جديدة لتلك المساحات. يرى الخادم الآخر رفض الربط عند اتصاله التالي.",
  'servers.status.stale': 'آخر حالة معروفة',
  'servers.status.unknown': 'لم يُبلَّغ عنها',
  'servers.nothing_to_show': 'لا يوجد ما يُعرض.',
  'servers.count_unreachable_title': 'لا يمكن الوصول إلى هذا الخادم حاليًا، وعدد شاشاته هو آخر عدد ورد منه',
  'servers.not_reachable': 'لا يمكن الوصول إليه',
  'servers.not_shared': 'غير مشارَك',
  'servers.tab.topology': 'المخطط',
  'servers.tab.clients': 'العملاء والوصول',
  'servers.tab.connect': 'إرسال التقارير إلى خادم أعلى',
  'servers.subtitle': 'خوادم ScreenTinker الأخرى المتصلة بهذا الخادم.',
  'servers.connect_btn': '+ ربط خادم',
  'servers.this_server_is': 'هذا الخادم هو',
  'servers.unnamed': 'بلا اسم',
  'servers.name_from_hostname': '(مأخوذ من اسم المضيف، وتعرضه الخوادم الأخرى)',
  'servers.rename_label': 'ما اسم هذا الخادم؟',
  'servers.rename_hint': 'يظهر هذا الاسم لدى كل خادم يرسل إليه هذا الخادم تقاريره. يصل مع التقرير التالي لا فورًا، ولا يغيّر شيئًا مما يُسمح لها برؤيته.',
  'servers.name_required': 'يحتاج الخادم إلى اسم.',
  'servers.name_save_failed': 'تعذّر حفظ الاسم.',
  'servers.batch_title': 'إرسال محتوى إلى عدة عملاء',
  'servers.batch_hint': 'حملة واحدة لعدة مواقع. يجلبها كل خادم بنفسه ويتحقق من إذنه، فهذا اختصار لك لا وصول إضافي.',
  'servers.choose_content': 'اختيار محتوى…',
  'servers.send_selected': 'إرسال إلى المحدد',
  'servers.customers_hint': 'يجمع العميل الخوادم التي تديرها لجهة واحدة. لا يرى فريقك إلا العملاء المعيّنين لهم.',
  'servers.customer_name_ph': 'اسم العميل',
  'servers.add_customer': 'إضافة عميل',
  'servers.unfiled_title': 'خوادم غير مرتبطة بعميل',
  'servers.unfiled_hint': 'ترسل هذه الخوادم تقاريرها إليك لكنها لا تتبع عميلًا بعد، فلا يمكن لأحد التصرف فيها.',
  'servers.choose_customer': 'اختر عميلًا',
  'servers.n_servers_one': 'خادم واحد',
  'servers.n_servers_other': '{n} خادم',
  'servers.n_servers_two': 'خادمان',
  'servers.n_servers_few': '{n} خوادم',
  'servers.n_servers_many': '{n} خادمًا',
  'servers.none_filed': 'لا توجد خوادم هنا بعد',
  'servers.send_content': 'إرسال محتوى',
  'servers.read_only_chip': 'للقراءة فقط (لم يسمحوا بالتغييرات)',
  'servers.may_change': 'يمكنك تغيير قوائم التشغيل على هذا الخادم.',
  'servers.may_change_left': 'يمكنك تغيير قوائم التشغيل على هذا الخادم (المساحة المتبقية {left}).',
  'servers.nobody_named': 'لا أحد معيّن لهذا العميل.',
  'servers.choose_colleague': 'اختر زميلًا',
  'servers.role_viewer': 'مشاهد: يرى بياناتهم',
  'servers.role_manager': 'مدير: يدير الربط',
  'servers.role_publisher': 'ناشر: يغيّر شاشاتهم',
  'servers.publisher_hint': 'لا يورَّث دور الناشر أبدًا، بل يُمنح لهذا العميل مباشرة. ومع ذلك يقرر خادم العميل نفسه ما يقبله، ويمكنه سحب الإذن في أي وقت.',
  'servers.loading_content': 'جارٍ تحميل المحتوى…',
  'servers.library_empty': 'مكتبتك فارغة.',
  'servers.choose_targets': 'اختر العملاء الذين تريد الإرسال إليهم.',
  'servers.choose_content_first': 'اختر محتوى أولًا.',
  'servers.sending_to': 'جارٍ الإرسال إلى {n}…',
  'servers.sent': 'أُرسل: {sent}.',
  'servers.sent_failed': 'أُرسل {sent}، وفشل {failed}.',
  'servers.chip_sent': 'أُرسل',
  'servers.chip_failed': 'فشل',
  'servers.stored': 'حُفظ {stored}',
  'servers.stored_held': 'حُفظ {stored}، والموجود مسبقًا {held}',
  'servers.no_reason': 'لم يُذكر سبب',
  'servers.customer_name_required': 'أعطِ العميل اسمًا.',
  'servers.filed': 'تم الربط بالعميل.',
  'servers.choose_colleague_first': 'اختر زميلًا أولًا.',
  'servers.into_workspace': 'إلى أي من مساحات عملهم',
  'servers.send_hint': 'قد تستغرق الملفات الكبيرة وقتًا: يجلبها خادمهم بنفسه ويستأنف إذا انقطع الاتصال، ويرفض ما يتجاوز المساحة التي سمحوا بها.',
  'servers.choose_workspace': 'اختر مساحة عمل على خادمهم.',
  'servers.sent_files_one': 'تم إرسال ملف واحد.',
  'servers.sent_files_other': 'تم إرسال {n} ملف.',
  'servers.sent_files_two': 'تم إرسال ملفين.',
  'servers.sent_files_few': 'تم إرسال {n} ملفات.',
  'servers.sent_files_many': 'تم إرسال {n} ملفًا.',
  'servers.sent_files_held_one': 'تم إرسال ملف واحد، والموجود مسبقًا {held}.',
  'servers.sent_files_held_other': 'تم إرسال {n} ملف، والموجود مسبقًا {held}.',
  'servers.sent_files_held_two': 'تم إرسال ملفين، والموجود مسبقًا {held}.',
  'servers.sent_files_held_few': 'تم إرسال {n} ملفات، والموجود مسبقًا {held}.',
  'servers.sent_files_held_many': 'تم إرسال {n} ملفًا، والموجود مسبقًا {held}.',
  'servers.content_sent': 'تم إرسال المحتوى.',
  'servers.search_ph': 'البحث في شاشات كل الخوادم',
  'servers.none_connected_yet': 'لا توجد خوادم متصلة بهذا الخادم بعد.',
  'servers.col.client': 'العميل',
  'servers.col.link': 'الربط',
  'servers.col.shares': 'ما يشاركه',
  'servers.col.transport': 'النقل',
  'servers.col.distance': 'المسافة',
  'servers.col.route': 'المسار',
  'servers.col.reached_through': 'عبر',
  'servers.no_screens_matched': 'لا توجد شاشات مطابقة.',
  'servers.n_screens_one': 'شاشة واحدة',
  'servers.n_screens_other': '{n} شاشة',
  'servers.n_screens_two': 'شاشتان',
  'servers.n_screens_few': '{n} شاشات',
  'servers.could_not_load': 'تعذّر التحميل: {error}',
  'servers.page_of': 'الصفحة {page} من {pages}',

  // ---- player_debug ----
  'player_debug.page_of': 'الصفحة {page} من {pages}',

  // ---- servers ----
  'servers.loading_topology': 'جارٍ تحميل المخطط…',
  'servers.fresh.live': 'سليم',
  'servers.fresh.unknown': 'لم يتزامن قط',
  'servers.hops_one': 'قفزة واحدة',
  'servers.hops_other': '{n} قفزة',
  'servers.hops_two': 'قفزتان',
  'servers.hops_few': '{n} قفزات',
  'servers.via_above': 'عبر الخادم الذي أعلاه',
  'servers.link_direct': 'رابط مباشر',
  'servers.links_through_one': 'روابط عبر خادم واحد آخر',
  'servers.links_through_other': 'روابط عبر {n} خادم آخر',
  'servers.links_through_two': 'روابط عبر خادمين آخرين',
  'servers.links_through_few': 'روابط عبر {n} خوادم أخرى',
  'servers.links_through_many': 'روابط عبر {n} خادمًا آخر',
  'servers.this_server': 'هذا الخادم',

  // ---- noc ----
  'noc.this_server': 'هذا الخادم',

  // ---- servers ----
  'servers.unassigned': 'غير معيّن',
  'servers.skew': 'فرق الساعة',
  'servers.nothing': 'لا شيء',
  'servers.tls_unverified': 'لم يُتحقق من TLS',
  'servers.open_noc': 'فتح لوحة المراقبة المباشرة',
  'servers.stat.connected': 'الخوادم المتصلة',
  'servers.stat.further': 'خوادم في مستويات أدنى',
  'servers.stat.deepest': 'أطول مسار',
  'servers.stat.hops_unit': 'قفزة',
  'servers.stat.depth_limit': 'حد العمق',
  'servers.stat.common_version': 'الإصدار الأكثر شيوعًا',
  'servers.estate_title': 'بنية شبكة الخوادم',
  'servers.paired_title': 'الخوادم المقترنة بهذا الخادم',
  'servers.none_connected': 'لا توجد خوادم متصلة.',
  'servers.indirect_title': 'خوادم متصلة عبر خادم آخر',
  'servers.indirect_hint': 'معروفة من المسار الذي سلكته تقاريرها فعلًا، لا مما أعلنته.',
  'servers.grant.health': 'هل الشاشات تعمل وكيف حالها',
  'servers.grant.identity': 'اسم كل شاشة وما تشغّله',
  'servers.grant.identity_warn': 'دون هذا تظهر الشاشات كمعرّفات مبهمة ولا يمكن البحث عنها بالاسم.',
  'servers.grant.network_lan': 'العناوين الخاصة على الشبكة المحلية',
  'servers.grant.network_lan_warn': 'مفيد للدعم في الموقع. لا يكشف الموقع لشخص من الخارج.',
  'servers.grant.display': 'ما تفعله أجهزة العرض',
  'servers.grant.content_metadata': 'المحتوى المجدول للعرض',
  'servers.grant.proof_of_play': 'إثبات عرض محتوى معيّن في أوقات معيّنة',
  'servers.grant.proof_of_play_warn': 'لا يُختصر أثناء النقل فيبقى صالحًا كإثبات، ويستهلك بيانات أكثر كلما زاد العمق.',
  'servers.grant.diagnostics': 'سبب حدوث المشكلات',
  'servers.grant.network_wan': 'عنوان الإنترنت العام الذي تظهر منه الشاشات',
  'servers.grant.network_wan_warn': '⚠️ يكشف الموقع: يمكن تحديد المدينة أو المبنى من العنوان العام.',
  'servers.grant.display_capture': 'صور فعلية لما على الشاشة',
  'servers.grant.display_capture_warn': '⚠️ قد تحتوي اللقطات على أي شيء كان على الشاشة، ومنه أي معلومات خاصة تظهر خلفه.',
  'servers.grant.replication': 'نسخة كاملة ومحدّثة من مساحات العمل المشارَكة، ليتمكن هذا الخادم من عرض لوحات تحكمها',
  'servers.grant.replication_warn': '⚠️ يُنسخ إلى هنا كل ما في تلك المساحات (الشاشات وقوائم التشغيل والمحتوى والجداول والأعضاء) ويبقى محدّثًا. لا تُنسخ كلمات المرور والرموز والأسرار أبدًا. يصبح هذا الخادم نسخة للقراءة فقط: يُحوَّل كل تغيير هنا إلى الخادم الآخر (PRIMARY_URL)، وإذا تعذّر الوصول إليه تفشل التغييرات وتستمر القراءة.',
  'servers.mint_title': 'السماح لخادم آخر بإرسال تقاريره إلى هذا الخادم',
  'servers.mint_hint': 'أنشئ رمزًا ثم أدخله على الخادم الآخر مع عنوان هذا الخادم. يُستخدم الرمز مرة واحدة وتنتهي صلاحيته قريبًا.',
  'servers.role_players': 'السماح للشاشات أيضًا بالاتصال بهذا الخادم',
  'servers.role_players_hint': 'يمكن توجيه شاشات المساحات المنسوخة إلى هذا الخادم. يتحقق منها الخادم الآخر (تبقى رموزها هناك)، وتعرض من النسخة الموجودة هنا، وترسل تقاريرها عبر هذا الخادم. يحتاج ذلك إلى النسخة أعلاه، ثم إلى سماح القائم على الخادم الآخر ضمن "ما يمكن لهذا الخادم تغييره" لديه.',
  'servers.role_cache': 'الاحتفاظ بنسخ من ملفات الوسائط هنا أيضًا',
  'servers.role_cache_hint': 'تُخزَّن وسائط المساحات المنسوخة على قرص هذا الخادم عند استخدامها (حتى REPLICA_CACHE_BYTES لكل خادم، و10 جيجابايت افتراضيًا)، فتبقى الملفات متاحة للوحات التحكم والشاشات هنا عند تعذّر الوصول إلى الخادم الآخر. تُحذف عند حذف الملف أو النسخة أو هذا الربط.',
  'servers.mint_btn': 'إنشاء رمز إقران',
  'servers.join_title': 'نسخ خادم يمكن الوصول إليه من هنا',
  'servers.join_hint': 'يتصل هذا الخادم بالآخر ويحتفظ بنسخة محدّثة من مساحات العمل التي يشاركها. احصل على دعوة من ذلك الخادم من قسم',
  'servers.join_hint_where': 'السماح لنسخة مطابقة بالاتصال بهذا الخادم',
  'servers.invite_code_ph': 'رمز الدعوة',
  'servers.join_cache': 'الاحتفاظ بنسخ من ملفات الوسائط هنا',
  'servers.join_cache_hint': 'حتى REPLICA_CACHE_BYTES (‏10 جيجابايت افتراضيًا)، فتستمر الشاشات هنا في الحصول على الملفات عند تعذّر الوصول إلى الخادم الآخر.',
  'servers.join_players_hint': 'يجب بعد ذلك أن يسمح به القائم على الخادم الآخر ضمن "ما يمكن لهذا الخادم تغييره هنا" لديه.',
  'servers.join_btn': 'انضمام',
  'servers.joined_hint': 'يبدأ النسخ فور قيام الاتصال.',
  'servers.code_valid': 'صالح حتى {time}، ولمرة واحدة. سيرى الخادم الآخر هذا الخادم باسم',
  'servers.code_allowed': 'سيُسمح له برؤية:',
  'servers.scope_none': 'لا تدير أي مساحة عمل على هذا الخادم، فلا شيء يمكنك مشاركته.',
  'servers.scope_title': 'ما تريد مشاركته',
  'servers.scope_all': 'كل مساحات العمل على هذا الخادم',
  'servers.scope_all_hint': 'تشمل المساحات التي تُنشأ لاحقًا. لا يمكن لغيرك اختيار هذا.',
  'servers.scope_owner_only': 'مشاركة كل مساحات العمل لمالك الخادم فقط. هذه هي المساحات التي تديرها.',
  'servers.wg.can_change': 'يمكنه تغيير شاشاتك',
  'servers.wg.read_only': 'للقراءة فقط (لا يمكن تغيير هذا الخادم من هناك)',
  'servers.wg.not_supported': 'غير مدعوم بعد',
  'servers.wg.summary': 'ما يمكن لهذا الخادم تغييره هنا',
  'servers.wg.storage_used': 'المساحة المستخدمة:',
  'servers.wg.storage_of': 'من {budget} ({pct}%).',
  'servers.wg.budget_label': 'المساحة المسموح بها للمحتوى الذي يرسله إليك',
  'servers.wg.budget_ph': 'مثال: 20',
  'servers.wg.budget_hint': 'إرسال المحتوى يعني تخزينه هنا، لذا هذا الحقل مطلوب. تخفيض القيمة لا يحذف شيئًا تلقائيًا.',
  'servers.wg.revoke': 'سحب إذن التغيير',
  'servers.wg.revoke_hint': 'سحب إذن التغيير يُبقي الربط وإرسال التقارير إلى الأعلى. ما أُرسل إلى هنا يبقى حتى تزيله.',
  'servers.wg.share_up': 'السماح لهذا الخادم بعرض شاشاتك على خادم أعلى',
  'servers.wg.share_up_hint': 'إذا كان يرسل تقاريره إلى خادم آخر فستظهر شاشاتك هناك أيضًا، بما تشاركه هنا فقط ومنسوبة إلى هذا الخادم. متوقف افتراضيًا.',
  'servers.wg.stored_title': 'ما يخزّنه هذا الخادم هنا',
  'servers.wg.log_title': 'ما غيّره هذا الخادم هنا',
  'servers.wg.which_ws': 'مساحات العمل التي يمكنه التغيير فيها',
  'servers.wg.no_ws': 'لا تدير أي مساحة عمل هنا.',
  'servers.wg.ws_failed': 'تعذّر تحميل مساحات العمل.',
  'servers.wg.stored_total': 'المخزّن {bytes}',
  'servers.wg.stored_unused': 'منها {bytes} لا تستخدمها أي قائمة تشغيل',
  'servers.wg.unused': 'غير مستخدم',
  'servers.wg.stored_none': 'لم يخزّن ذلك الخادم شيئًا هنا.',
  'servers.wg.applied': 'نُفّذ',
  'servers.wg.refused': 'رُفض',
  'servers.wg.log_none': 'لم يغيّر ذلك الخادم شيئًا هنا.',
  'servers.n_bytes': '{n} بايت',
  'servers.connect.name_seen': 'ترى الخوادم الأخرى هذا الاسم.',
  'servers.connect.id_is': 'معرّفه في شبكة الخوادم',
  'servers.connect.id_unassigned': 'لم يُحدد بعد',
  'servers.connect.id_hint': 'يُنشأ هنا ولا يُسجَّل في أي مكان، إذ لا يوجد دليل مركزي.',
  'servers.connect.report_title': 'إرسال تقارير هذا الخادم إلى خادم آخر',
  'servers.connect.pairing_code_ph': 'رمز الإقران',
  'servers.connect.invite_title': 'أو السماح لنسخة مطابقة بالاتصال بهذا الخادم',
  'servers.connect.invite_hint': 'لنسخة مطابقة لا يستطيع هذا الخادم الوصول إليها، مثل كمبيوتر خلف جهاز توجيه. تنسخ مساحات العمل المختارة أعلاه وتُبقي الاتصال مفتوحًا بنفسها. تعمل الدعوة مرة واحدة لمدة 7 أيام.',
  'servers.connect.invite_btn': 'إنشاء دعوة لنسخة مطابقة',
  'servers.connect.reports_to': 'يرسل هذا الخادم تقاريره إلى',
  'servers.connect.server_id': 'الخادم {id}',
  'servers.connect.severed': 'مقطوع',
  'servers.connect.shares': 'يشارك: {list}',
  'servers.connect.workspaces_label': 'مساحات العمل:',
  'servers.connect.ws_all': 'الكل، ومنها ما يُنشأ لاحقًا',
  'servers.connect.last_synced': 'آخر مزامنة: {time}',
  'servers.connect.stop_reporting': 'إيقاف إرسال التقارير',
  'servers.connect.connected_to': 'متصل بـ',
  'servers.connect.open_invites': 'الدعوات المفتوحة',
  'servers.connect.every_ws': 'كل مساحات العمل',
  'servers.connect.n_ws_one': 'مساحة عمل واحدة',
  'servers.connect.n_ws_other': '{n} مساحة عمل',
  'servers.connect.n_ws_two': 'مساحتا عمل',
  'servers.connect.n_ws_few': '{n} مساحات عمل',
  'servers.connect.until': 'حتى {time}',
  'servers.connect.by': 'بواسطة {name}',
  'servers.connect.invite_enter': 'على النسخة المطابقة، أدخل',
  'servers.connect.invite_code_hint': 'وهذا الرمز (أو ضعهما في مثبّتها كـ PRIMARY_URL وREPLICA_JOIN_CODE). صالح لمرة واحدة حتى {time}. ستنسخ',
  'servers.connect.invite_all': 'كل مساحات العمل، ومنها ما يُنشأ لاحقًا',
  'servers.connect.stopped': 'توقف إرسال التقارير.',

  // ---- corp ----
  'corp.badge.locked': 'المقر الرئيسي · مقفلة',
  'corp.badge.dark': 'أطفأها المقر الرئيسي',
  'corp.preview.dark': 'أطفأها المقر الرئيسي',
  'corp.tip.locked': 'يحدد المقر الرئيسي ما تعرضه هذه الشاشة. يمكنك تغيير مساحاتك المحلية.',
  'corp.tip.dark': 'أطفأ المقر الرئيسي هذه الشاشة، ولا يعيد تشغيلها إلا مسؤولو مؤسستك.',
  'corp.err.CORPORATE_LOCKED': 'هذا جزء من قائمة المقر الرئيسي "{name}"، فلا يمكن تغييره هنا. يمكنك تغيير ما يُعرض في مساحتك المحلية بدلًا منه.',
  'corp.err.CORPORATE_NO_SLOT': 'تعرض هذه الشاشة قائمة المقر الرئيسي "{name}". ليست فيها مساحة لمحتوى محلي، فلا يمكن إضافة شيء هنا. اطلبها من مسؤول مؤسستك إن احتجت.',
  'corp.err.CORPORATE_SLOT_REQUIRED': 'في قائمة المقر الرئيسي "{name}" أكثر من مساحة محلية. اختر المساحة التي تريد الإضافة إليها.',
  'corp.err.CORPORATE_OVERRIDE': 'يجب أن تعرض هذه الشاشة قائمة المقر الرئيسي "{name}". لا يغيّر ذلك إلا مسؤولو مؤسستك.',
  'corp.err.CORPORATE_SCHEDULE': 'تعرض هذه الشاشة قائمة المقر الرئيسي "{name}"، فلن يظهر أي جدول هنا. لتغيير ما يُعرض في أوقات معينة، حدد أوقاتًا للعناصر في مساحتك المحلية.',
  'corp.err.CORPORATE_MANDATE_SHADOWS': 'تعرض هذه الشاشة قائمة المقر الرئيسي "{name}" بسبب التعيين على {target}. غيّر ذلك التعيين بدلًا من هذا.',
  'corp.err.CORPORATE_EDIT_IN_EDITOR': 'هذا العنصر من قائمة المقر الرئيسي "{name}". عدّله في تلك القائمة.',
  'corp.err.CORPORATE_MEDIA': 'تستخدمه قائمة المقر الرئيسي "{name}". لا يغيّره أو يحذفه إلا مسؤولو مؤسستك.',
  'corp.err.CORPORATE_AUTHOR_REQUIRED': 'لا يغيّر قوائم المقر الرئيسي إلا مسؤولو مؤسستك.',
  'corp.err.CORPORATE_ADMIN_REQUIRED': 'لا يعيّن قوائم المقر الرئيسي أو يغيّر هذه الإعدادات إلا مالكو مؤسستك ومسؤولوها.',
  'corp.err.CORPORATE_TOKEN': 'لا يمكن تغيير قوائم المقر الرئيسي برمز API. سجّل الدخول إلى لوحة التحكم كمسؤول للمؤسسة.',
  'corp.err.CORPORATE_DEVICE_CONTROL': 'تعرض هذه الشاشة قائمة المقر الرئيسي "{name}"، فلا يفعل ذلك إلا مسؤولو مؤسستك. ما زال بإمكانك إعادة تشغيلها وتغيير مستوى صوتها.',
  'corp.err.CORPORATE_UNAVAILABLE': 'قوائم المقر الرئيسي غير متاحة على هذا الخادم: فشل فحص سلامة الترقية. راجع سجل الخادم.',
  'corp.err.CORPORATE_DISABLED': 'قوائم المقر الرئيسي متوقفة لهذه المؤسسة.',
  'corp.err.CORPORATE_NOT_PUBLISHED': 'انشر قائمة التشغيل هذه قبل تعيينها، وإلا فلن تجد الشاشات ما تعرضه.',
  'corp.err.CORPORATE_NESTED': 'لا يمكن وضع قائمة من المقر الرئيسي داخل قائمة أخرى. عيّنها للفروع بدلًا من ذلك.',
  'corp.err.CORPORATE_SMART': 'لا يمكن أن تكون قائمة المقر الرئيسي ذكية. ضع قائمة ذكية داخلها بدلًا من ذلك.',
  'corp.no': 'لا',

  // ---- trust ----
  'trust.no': 'لا',

  // ---- ai_guide ----
  'ai_guide.cap.no': 'لا',

  // ---- corp ----
  'corp.minutes_one': 'دقيقة واحدة',
  'corp.minutes_other': '{n} دقيقة',
  'corp.minutes_two': 'دقيقتان',
  'corp.minutes_few': '{n} دقائق',
  'corp.n_screens_one': 'شاشة واحدة',
  'corp.n_screens_other': '{n} شاشة',
  'corp.n_screens_two': 'شاشتان',
  'corp.n_screens_few': '{n} شاشات',
  'corp.n_places_one': 'مكان واحد',
  'corp.n_places_other': '{n} مكان',
  'corp.n_places_two': 'مكانان',
  'corp.n_places_few': '{n} أماكن',
  'corp.n_places_many': '{n} مكانًا',
  'corp.n_items_one': 'عنصر واحد',
  'corp.n_items_other': '{n} عنصر',
  'corp.n_items_two': 'عنصران',
  'corp.n_items_few': '{n} عناصر',
  'corp.n_items_many': '{n} عنصرًا',
  'corp.n_slots_one': 'مساحة محلية واحدة',
  'corp.n_slots_other': '{n} مساحة محلية',
  'corp.n_slots_two': 'مساحتان محليتان',
  'corp.n_slots_few': '{n} مساحات محلية',
  'corp.n_workspaces_one': 'مساحة عمل واحدة',
  'corp.n_workspaces_other': '{n} مساحة عمل',
  'corp.n_workspaces_two': 'مساحتا عمل',
  'corp.n_workspaces_few': '{n} مساحات عمل',
  'corp.n_schedules_one': 'جدول واحد',
  'corp.n_schedules_other': '{n} جدول',
  'corp.n_schedules_two': 'جدولان',
  'corp.n_schedules_few': '{n} جداول',
  'corp.n_schedules_many': '{n} جدولًا',
  'corp.n_screen_playlists_one': 'قائمة تشغيل خاصة بشاشة',
  'corp.n_screen_playlists_other': '{n} قائمة تشغيل خاصة بشاشات',
  'corp.n_screen_playlists_two': 'قائمتا تشغيل خاصتان بشاشات',
  'corp.n_screen_playlists_few': '{n} قوائم تشغيل خاصة بشاشات',
  'corp.n_store_layouts_one': 'تخطيط فرع واحد',
  'corp.n_store_layouts_other': '{n} تخطيط للفروع',
  'corp.n_store_layouts_two': 'تخطيطان للفروع',
  'corp.n_store_layouts_few': '{n} تخطيطات للفروع',
  'corp.n_store_layouts_many': '{n} تخطيطًا للفروع',
  'corp.badge.corporate': 'المقر الرئيسي',
  'corp.preview.tag_corporate': 'المقر الرئيسي',
  'corp.badge.your_slot': 'مساحتك المحلية',
  'corp.badge.local_slot': 'مساحة محلية',
  'corp.hq.slot_unnamed': 'مساحة محلية',
  'corp.status.never': 'لم تُنشر بعد',
  'corp.badge.emergency': 'طوارئ · المقر الرئيسي',
  'corp.badge.paused_one': 'أوقفها المقر الرئيسي مؤقتًا على شاشة واحدة',
  'corp.badge.paused_other': 'أوقفها المقر الرئيسي مؤقتًا على {n} شاشة',
  'corp.badge.paused_two': 'أوقفها المقر الرئيسي مؤقتًا على شاشتين',
  'corp.badge.paused_few': 'أوقفها المقر الرئيسي مؤقتًا على {n} شاشات',
  'corp.tip.corporate': 'قائمة المقر الرئيسي، ولا يمكن للفروع تغييرها.',
  'corp.tip.your_slot': 'تُعرض في "{slot}" ضمن قائمة المقر الرئيسي "{playlist}"',
  'corp.tip.paused': 'تُعرض قائمة المقر الرئيسي مكان هذه، وتعود هذه عندما يزيلها المقر الرئيسي.',
  'corp.locked.title': 'حدده المقر الرئيسي',
  'corp.store.set_by': 'حدده المقر الرئيسي',
  'corp.locked.edit_slot': 'تعديل مساحتك المحلية',
  'corp.locked.volume': 'ما زال بإمكانك تغيير مستوى صوت هذه الشاشة.',
  'corp.level.workspace': 'الكل في {name}',
  'corp.level.group': 'المجموعة {name}',
  'corp.target.group': 'المجموعة {name}',
  'corp.level.wall': 'جدار الفيديو {name}',
  'corp.target.wall': 'جدار الفيديو {name}',
  'corp.level.screen': 'هذه الشاشة',
  'corp.level.named_screen': 'الشاشة {name}',
  'corp.target.device': 'الشاشة {name}',
  'corp.level.this_workspace': 'الكل في مساحة العمل هذه',
  'corp.target.workspace': 'مساحة العمل {name}',
  'corp.kind.org': 'المؤسسة كلها',
  'corp.where.org': 'المؤسسة كلها',
  'corp.limit.items_one': 'عنصر واحد',
  'corp.limit.items_other': '{n} عنصر',
  'corp.limit.items_two': 'عنصران',
  'corp.limit.items_few': '{n} عناصر',
  'corp.limit.items_many': '{n} عنصرًا',
  'corp.limit.seconds_one': 'ثانية واحدة',
  'corp.limit.seconds_other': '{n} ثانية',
  'corp.limit.seconds_two': 'ثانيتان',
  'corp.limit.seconds_few': '{n} ثوانٍ',
  'corp.limit.up_to': 'بحد أقصى {limits}',
  'corp.limit.none': 'بلا حد',

  // ---- led ----
  'led.no_limit': 'بلا حد',

  // ---- corp ----
  'corp.picker.plays_hq': 'تعرض قائمة المقر الرئيسي',
  'corp.ctx.bar': 'أنت تعدّل في المقر الرئيسي ({name}). تستخدم عمليات الرفع والاختيار هنا مساحة عمل المقر الرئيسي.',
  'corp.ctx.back': 'العودة إلى {name}',
  'corp.ctx.switching': 'جارٍ فتح مساحة عمل المقر الرئيسي ({name})…',
  'corp.ctx.switch_failed': 'تعذّر الانتقال إلى مساحة عمل المقر الرئيسي.',
  'corp.page.no_org': 'تتبع قوائم المقر الرئيسي مؤسسة، وهذا الحساب ليس ضمن أي مؤسسة.',
  'corp.page.setup': 'اختر مساحة عمل للمقر الرئيسي أولًا. قوائمها هي التي لا يمكن للفروع تغييرها.',
  'corp.page.open_settings': 'فتح الإعدادات',
  'corp.page.off': 'قوائم المقر الرئيسي متوقفة لهذه المؤسسة، فلا يُعرض شيء منها على أي شاشة. تنبيهات الطوارئ ما زالت تعمل.',
  'corp.hq.title': 'المقر الرئيسي',
  'corp.group.why': 'المقر الرئيسي',
  'corp.hq.subtitle': 'القوائم التي لا يمكن للفروع تغييرها، وأماكن عرضها، ومساحات الفروع، وتنبيهات الطوارئ. تُحفظ في {name}.',
  'corp.hq.new': 'قائمة جديدة للمقر الرئيسي',
  'corp.hq.new_help': 'أضف محتوى علامتك، ثم اختر مكان عرضه. أضف مساحات محلية لما تملؤه الفروع بنفسها.',
  'corp.hq.promote': 'تحويل قائمة موجودة إلى قائمة للمقر الرئيسي',
  'corp.hq.promote_help': 'لن تتمكن الفروع من تغييرها. لا يمكن تحويل القوائم الذكية أو المُنشأة تلقائيًا أو قوائم عروض الشرائح.',
  'corp.hq.promote_none': 'لا توجد قوائم عادية في مساحة عمل المقر الرئيسي للاختيار منها.',
  'corp.hq.promote_go': 'تحويل',
  'corp.hq.promoted': 'أصبحت قائمة للمقر الرئيسي. اختر مكان عرضها.',
  'corp.hq.demote': 'تحويل إلى قائمة عادية',
  'corp.hq.demote_confirm': 'تصبح "{name}" قائمة عادية يمكن لمحرري مساحة عمل المقر الرئيسي تغييرها. يجب ألا تكون معروضة في أي مكان كقائمة للمقر الرئيسي.',
  'corp.hq.demoted': 'أصبحت "{name}" قائمة عادية.',
  'corp.hq.empty': 'لا توجد قوائم للمقر الرئيسي بعد. أنشئ واحدة، وأضف محتوى علامتك، ثم اختر مكان عرضها.',
  'corp.hq.plays_on': 'أماكن العرض: {screens} في {places}',
  'corp.hq.not_playing': 'لا تُعرض في أي مكان بعد',
  'corp.hq.banner_one': 'قائمة المقر الرئيسي · لا يمكن للفروع تغييرها · تُعرض على شاشة واحدة',
  'corp.hq.banner_other': 'قائمة المقر الرئيسي · لا يمكن للفروع تغييرها · تُعرض على {n} شاشة',
  'corp.hq.banner_two': 'قائمة المقر الرئيسي · لا يمكن للفروع تغييرها · تُعرض على شاشتين',
  'corp.hq.banner_few': 'قائمة المقر الرئيسي · لا يمكن للفروع تغييرها · تُعرض على {n} شاشات',
  'corp.hq.read_only': 'لا يغيّر قوائم المقر الرئيسي إلا مسؤولو مؤسستك. يمكنك الاطلاع، والموافقة على التغييرات إذا كنت مراجعًا في مساحة العمل هذه.',
  'corp.hq.waiting_admin': 'بانتظار مسؤول لنشرها',
  'corp.hq.publish_n_one': 'النشر على شاشة واحدة',
  'corp.hq.publish_n_other': 'النشر على {n} شاشة',
  'corp.hq.publish_n_two': 'النشر على شاشتين',
  'corp.hq.publish_n_few': 'النشر على {n} شاشات',
  'corp.hq.preview': 'معاينة شاشة',
  'corp.hq.add_slot': 'إضافة مساحة محلية',
  'corp.hq.slot_settings': 'إعدادات المساحة',
  'corp.hq.slot_settings_title': 'المساحة المحلية: {name}',
  'corp.hq.remove_slot': 'إزالة المساحة',
  'corp.hq.remove_slot_confirm_one': 'هل تريد إزالة المساحة "{name}"؟ تحتفظ الفروع بمحتواها لها (مستوى واحد)، فتعود المساحة إذا تجاهلت هذه المسودة أو استعدت إصدارًا سابقًا. يتوقف عرضها عند النشر.',
  'corp.hq.remove_slot_confirm_other': 'هل تريد إزالة المساحة "{name}"؟ تحتفظ الفروع بمحتواها لها (المستويات: {n})، فتعود المساحة إذا تجاهلت هذه المسودة أو استعدت إصدارًا سابقًا. يتوقف عرضها عند النشر.',
  'corp.hq.slot_removed': 'أُزيلت المساحة من المسودة. انشر التغييرات لإزالتها من الشاشات.',
  'corp.hq.slot_saved': 'تم الحفظ. تسري التغييرات عند النشر.',
  'corp.hq.slot_row': 'مساحة محلية: {name}، تضيف إليها الفروع {limits}',
  'corp.hq.slot_empty_fallback': 'إذا تركها الفرع فارغة: {name}',
  'corp.hq.slot_empty_skip': 'إذا تركها الفرع فارغة يتم تخطيها',
  'corp.hq.slot_levels_one': 'مستوى واحد في الفروع لديه محتوى',
  'corp.hq.slot_levels_other': 'مستويات الفروع التي لديها محتوى: {n}',
  'corp.hq.slot_name_ph': 'عرض الفرع',
  'corp.hq.slot_help_label': 'ما تقوله للفروع',
  'corp.hq.slot_help_ph': 'عرضكم الأسبوعي. أفقي، 1920×1080.',
  'corp.hq.slot_max_sec': 'أقصى عدد ثوانٍ في الدورة',
  'corp.hq.slot_allow_video': 'السماح بالفيديو',
  'corp.hq.slot_allow_widgets': 'السماح بالأدوات',
  'corp.hq.slot_fallback': 'عندما يتركها الفرع فارغة، اعرض',
  'corp.hq.slot_fallback_none': 'لا شيء، تخطَّ المساحة',
  'corp.hq.slot_fallback_sec': 'المدة (بالثواني)',
  'corp.hq.slot_video_note': 'تُعرض الفيديوهات دائمًا حتى نهايتها، فيُحسب الفيديو بطوله الكامل.',
  'corp.hq.slot_apply_note': 'تسري التغييرات عند النشر.',
  'corp.hq.slot_impact': 'الحالي: {live} · بعد النشر: {next} · الفروع التي لديها أكثر من ذلك: {k}، وسيتوقف عرض محتواها حتى تزيل بعضه.',
  'corp.preview.pick': 'اختر شاشة…',
  'corp.preview.draft': 'إظهار ما ستعرضه بعد النشر',
  'corp.preview.draft_note': 'بعد النشر التالي',
  'corp.preview.no_screens': 'لا توجد شاشات في هذه المؤسسة بعد.',
  'corp.preview.plays': 'تعرض قائمة المقر الرئيسي "{name}" (محددة لـ {target})',
  'corp.preview.not_mandated': 'تعرض هذه الشاشة قائمة فرعها لا قائمة المقر الرئيسي.',
  'corp.preview.empty': 'لا يُعرض شيء هنا.',
  'corp.preview.total': 'طول الدورة {len}',
  'corp.preview.slot_sec': '"{slot}" ‏{len}',
  'corp.preview.tag_slot': 'المساحة "{slot}": {level}',
  'corp.preview.tag_fallback_for': 'احتياطي "{slot}"',
  'corp.preview.tag_skipped': 'تم تخطيها (مساحة فارغة)',
  'corp.preview.tag_store': 'خاص بالفرع',
  'corp.where.title': 'مكان العرض',
  'corp.where.assign': 'اختيار مكان العرض',
  'corp.where.full_screen': 'ملء الشاشة، دون استخدام تخطيطات الفروع',
  'corp.where.full_screen_short': 'ملء الشاشة',

  // ---- mixer ----
  'mixer.gfx.title.sub': 'ملء الشاشة',
  'mixer.guest_layout.grid': 'ملء الشاشة',

  // ---- corp ----
  'corp.where.dark': 'إطفاء هذه الشاشات بدلًا من ذلك',
  'corp.where.dark_help': 'تبقى سوداء حتى تزيل هذا.',
  'corp.where.wall_member': 'ضمن جدار الفيديو {name}',
  'corp.where.wall_note': 'تُختار شاشات جدار الفيديو كجدار كامل، فلا ينقسم أبدًا.',
  'corp.where.step_playlist': '1. أي قائمة تشغيل',
  'corp.where.step_where': '2. أين',
  'corp.where.publish_first': 'انشرها أولًا',
  'corp.where.hq_ws': 'المقر الرئيسي',
  'corp.where.replicated': 'مشارَكة مع خادم آخر',
  'corp.where.no_targets': 'لا يوجد في هذه المؤسسة',
  'corp.where.preview_one': 'ستنتقل شاشة واحدة ({w}) إلى "{name}". يتوقف مؤقتًا حتى تزيل هذا: {k} و{j} و{l}.',
  'corp.where.preview_other': 'ستنتقل {n} شاشة ({w}) إلى "{name}". يتوقف مؤقتًا حتى تزيل هذا: {k} و{j} و{l}.',
  'corp.where.preview_two': 'ستنتقل شاشتان ({w}) إلى "{name}". يتوقف مؤقتًا حتى تزيل هذا: {k} و{j} و{l}.',
  'corp.where.preview_few': 'ستنتقل {n} شاشات ({w}) إلى "{name}". يتوقف مؤقتًا حتى تزيل هذا: {k} و{j} و{l}.',
  'corp.where.triggers_hidden_one': 'مشغّل شرطي واحد للفروع لن يظهر على هذه الشاشات:',
  'corp.where.triggers_hidden_other': '{n} مشغّل شرطي للفروع لن يظهر على هذه الشاشات:',
  'corp.where.triggers_hidden_two': 'مشغّلان شرطيان للفروع لن يظهرا على هذه الشاشات:',
  'corp.where.triggers_hidden_few': '{n} مشغّلات شرطية للفروع لن تظهر على هذه الشاشات:',
  'corp.where.triggers_hidden_many': '{n} مشغّلًا شرطيًا للفروع لن يظهر على هذه الشاشات:',
  'corp.where.triggers_limited_one': 'مشغّل شرطي واحد للفروع محدود على هذه الشاشات (ينتهي عندما يتوقف مرسله):',
  'corp.where.triggers_limited_other': '{n} مشغّل شرطي للفروع محدود على هذه الشاشات (ينتهي عندما يتوقف مرسله):',
  'corp.where.triggers_limited_two': 'مشغّلان شرطيان للفروع محدودان على هذه الشاشات (ينتهي كل منهما عندما يتوقف مرسله):',
  'corp.where.triggers_limited_few': '{n} مشغّلات شرطية للفروع محدودة على هذه الشاشات (ينتهي كل منها عندما يتوقف مرسله):',
  'corp.where.triggers_limited_many': '{n} مشغّلًا شرطيًا للفروع محدودًا على هذه الشاشات (ينتهي كل منها عندما يتوقف مرسله):',
  'corp.where.triggers_line': '{ws}: {name} ({screens})',
  'corp.where.triggers_change_policy': 'يمكنك تغيير ذلك من "مشغّلات الفروع" في الإعدادات.',
  'corp.move.title': 'مشغّلات الفروع على هذه الشاشات',
  'corp.move.triggers_left_one': 'مشغّل شرطي واحد من مساحة العمل التي تغادرها لن يصل إليها بعد الآن:',
  'corp.move.triggers_left_other': '{n} مشغّل شرطي من مساحة العمل التي تغادرها لن يصل إليها بعد الآن:',
  'corp.move.triggers_left_two': 'مشغّلان شرطيان من مساحة العمل التي تغادرها لن يصلا إليها بعد الآن:',
  'corp.move.triggers_left_few': '{n} مشغّلات شرطية من مساحة العمل التي تغادرها لن تصل إليها بعد الآن:',
  'corp.move.triggers_left_many': '{n} مشغّلًا شرطيًا من مساحة العمل التي تغادرها لن يصل إليها بعد الآن:',
  'corp.move.nothing_changed': 'لم يتغير شيء.',
  'corp.where.exclude_hint': 'لاستثناء مساحة عمل، عيّن القائمة لكل مساحة على حدة.',
  'corp.where.no_change': 'لا تتغير أي شاشة: تعرض هذا بالفعل.',
  'corp.where.empty': 'لا تُعرض في أي مكان بعد. اختر مؤسستك كلها أو مساحة عمل أو مجموعة أو شاشة واحدة.',
  'corp.where.prefer_levels': 'فضّل مساحة عمل أو مجموعة أو جدار فيديو على الشاشات المفردة: الشاشة التي يُلغى إقرانها ثم تُقرن من جديد تُعد شاشة جديدة.',
  'corp.where.store_triggers_allowed': 'ما زال بإمكان الفروع تغطية قائمة المقر الرئيسي بمشغّلاتها ما دامت ترسلها. لمنع ذلك اختر "عدم إظهار مشغّلات الفروع" ضمن مشغّلات الفروع.',
  'corp.where.disable_confirm_one': 'تعود شاشة واحدة إلى قائمة فرعها الآن. يمكنك تفعيله من جديد لاحقًا.',
  'corp.where.disable_confirm_other': 'تعود {n} شاشة إلى قوائم فروعها الآن. يمكنك تفعيله من جديد لاحقًا.',
  'corp.where.disable_confirm_two': 'تعود شاشتان إلى قوائم فروعهما الآن. يمكنك تفعيله من جديد لاحقًا.',
  'corp.where.disable_confirm_few': 'تعود {n} شاشات إلى قوائم فروعها الآن. يمكنك تفعيله من جديد لاحقًا.',
  'corp.where.remove_confirm_one': '{target}: تعود شاشة واحدة إلى قائمة فرعها وجداوله وتخطيطاته الآن.',
  'corp.where.remove_confirm_other': '{target}: تعود {n} شاشة إلى قوائم فروعها وجداولها وتخطيطاتها الآن.',
  'corp.where.remove_confirm_two': '{target}: تعود شاشتان إلى قوائم فروعهما وجداولها وتخطيطاتها الآن.',
  'corp.where.remove_confirm_few': '{target}: تعود {n} شاشات إلى قوائم فروعها وجداولها وتخطيطاتها الآن.',
  'corp.where.changed_screens_one': 'تم. تغيّرت شاشة واحدة.',
  'corp.where.changed_screens_other': 'تم. تغيّرت {n} شاشة.',
  'corp.where.changed_screens_two': 'تم. تغيّرت شاشتان.',
  'corp.where.changed_screens_few': 'تم. تغيّرت {n} شاشات.',
  'corp.slots.title': 'مساحات الفروع',
  'corp.slots.filled': 'ممتلئة',
  'corp.slots.partly': 'ممتلئة على بعض الشاشات',
  'corp.slots.fallback': 'تستخدم الاحتياطي',
  'corp.slots.skipped': 'يتم تخطيها',
  'corp.slots.over': 'لا تُعرض: تجاوزت الحد',
  'corp.slots.only_problems': 'المشكلات فقط',
  'corp.slots.col_slot': 'المساحة',
  'corp.slots.col_levels': 'محتوى الفرع',
  'corp.slots.screens_filled': 'الشاشات الممتلئة: {n} من {of}',
  'corp.slots.empty': 'لا توجد مساحات محلية منشورة تُعرض في أي مكان بعد.',
  'corp.slots.no_problems': 'لا مشكلات: كل مساحات الفروع ممتلئة.',
  'corp.slots.airtime': 'وقت عرض محتوى المقر الرئيسي',
  'corp.slots.last_days_one': 'آخر يوم',
  'corp.slots.last_days_other': 'آخر {n} يوم',
  'corp.slots.last_days_two': 'آخر يومين',
  'corp.slots.last_days_few': 'آخر {n} أيام',
  'corp.slots.last_days_many': 'آخر {n} يومًا',
  'corp.slots.by_workspace': 'حسب مساحة العمل',
  'corp.slots.by_playlist': 'حسب قائمة المقر الرئيسي',
  'corp.slots.time': 'الوقت على الشاشة',
  'corp.slots.no_plays': 'لم تُسجَّل مرات عرض في هذه الفترة.',
  'corp.slots.airtime_note': 'يحسب مرات عرض محتوى المقر الرئيسي على شاشات مؤسستك. المحتوى المستخدم في أكثر من قائمة يُحسب لكل منها.',
  'corp.em.title': 'تنبيهات الطوارئ',
  'corp.settings.emergency': 'تنبيهات الطوارئ',
  'corp.em.off_banner': 'تنبيهات الطوارئ متوقفة لمؤسستك، ولن تظهر على أي شاشة حتى يفعّلها مالك أو مسؤول.',
  'corp.em.how_title': 'طريقة إطلاقه',
  'corp.em.how': 'يعمل "التفعيل الآن" من هنا للشاشات المتصلة (وتستلمه غير المتصلة عند عودتها ما دام مفعّلًا). لإطلاقه من لوحة إنذار حريق أو نظام إنذار، يجب أن يرسل ذلك النظام رمز التنبيه إلى كل شاشة على شبكة الفرع، فأعطِ كل فرع ورقة التركيب الخاصة به. في الحالتين لا يصل إلا إلى الشاشات التي فُعّلت فيها المشغّلات الشرطية.',
  'corp.em.new': 'تنبيه طوارئ جديد',
  'corp.em.empty': 'لا توجد تنبيهات طوارئ بعد.',
  'corp.em.target_missing': 'لا يوجد ما يعرضه هذا التنبيه: حُذفت قائمة تشغيله. عدّل التنبيه واختر قائمة منشورة.',
  'corp.em.target_unpublished': 'لا يوجد ما يعرضه هذا التنبيه: لم تُنشر قائمة تشغيله قط. انشرها أو عدّل التنبيه.',
  'corp.em.target_empty': 'لا يوجد ما يعرضه هذا التنبيه: قائمة تشغيله فارغة. أضف شيئًا وانشره، أو عدّل التنبيه.',
  'corp.em.live': 'ظاهر الآن',
  'corp.em.live_left': 'ظاهر الآن · بقي {left}',
  'corp.em.alert_off_tip': 'هذا التنبيه متوقف. فعّله قبل إطلاقه.',
  'corp.em.activate': 'التفعيل الآن',
  'corp.em.activate_confirm_one': 'هل تريد عرض "{name}" على شاشة واحدة الآن لمدة أقصاها {duration}؟ تستلمه الشاشة غير المتصلة عند عودتها إذا كان ما زال مفعّلًا.',
  'corp.em.activate_confirm_other': 'هل تريد عرض "{name}" على {n} شاشة الآن لمدة أقصاها {duration}؟ تستلمه الشاشات غير المتصلة عند عودتها إذا كان ما زال مفعّلًا.',
  'corp.em.activate_confirm_two': 'هل تريد عرض "{name}" على شاشتين الآن لمدة أقصاها {duration}؟ تستلمه الشاشات غير المتصلة عند عودتها إذا كان ما زال مفعّلًا.',
  'corp.em.activate_confirm_few': 'هل تريد عرض "{name}" على {n} شاشات الآن لمدة أقصاها {duration}؟ تستلمه الشاشات غير المتصلة عند عودتها إذا كان ما زال مفعّلًا.',
  'corp.em.activated': 'يظهر الآن على الشاشات المتصلة ({online}). تستلمه الشاشات غير المتصلة ({offline}) عند عودتها. الشاشات التي لا تستطيع استلامه: {not}.',
  'corp.em.end_confirm': 'هل تريد إنهاء "{name}" الآن؟ تعود كل شاشة إلى ما كانت تعرضه.',
  'corp.em.ended': 'انتهى التنبيه. تعود الشاشات إلى ما كانت تعرضه.',
  'corp.em.duration': 'مدة العرض القصوى',
  'corp.em.note': 'ملاحظة (تُحفظ في سجل النشاط)',
  'corp.em.cov_trigger': 'جاهزة لإشارات الإنذار: {r} من {t} من الشاشات',
  'corp.em.cov_activate': 'يصل إليها "التفعيل الآن": {a} من {t} (المتصلة الآن: {o})',
  'corp.em.coverage': 'الشاشات التي يصل إليها',
  'corp.em.cant_receive_one': 'شاشة واحدة لا تستطيع استلامه',
  'corp.em.cant_receive_other': '{n} شاشة لا تستطيع استلامه',
  'corp.em.cant_receive_two': 'شاشتان لا تستطيعان استلامه',
  'corp.em.cant_receive_few': '{n} شاشات لا تستطيع استلامه',
  'corp.em.reason.switch_off': 'تنبيهات الطوارئ متوقفة للمؤسسة',
  'corp.em.reason.listener_off': 'المشغّلات الشرطية متوقفة على هذه الشاشة (اختار الفرع ذلك قبل تفعيل تنبيهات الطوارئ)',
  'corp.em.reason.platform': 'هذا النوع من الشاشات لا يستقبل المشغّلات الشرطية',
  'corp.em.reason.no_secret': 'لم يُحدد سر للمشغّلات، فلا يصل إليها أي نظام إنذار',
  'corp.em.reason.collision': 'يتعارض رمز في الفرع مع هذا التنبيه',
  'corp.em.reason.not_synced': 'لم تتصل منذ أن غيّرت هذا التنبيه',
  'corp.em.reason.offline': 'غير متصلة الآن (يصل إليها "التفعيل الآن" عند عودتها)',
  'corp.em.reason.disabled': 'التنبيه متوقف',
  'corp.em.sheet': 'تنزيل ورقة التركيب',
  'corp.em.sheet_help': 'كل ما يحتاجه فني الفرع لتوصيل الإنذار بكل شاشة. تحتوي على أسرار، فلا تشاركها إلا مع من يركّبون الإنذار. يُسجَّل كل فتح لها.',
  'corp.em.codes': 'رمز التنبيه: {fire} · رمز الإنهاء: {clear}',
  'corp.em.col_ip': 'عنوان LAN',
  'corp.em.col_ports': 'يستقبل على',
  'corp.em.col_secret': 'السر',

  // ---- bi ----
  'bi.check_secret': 'السر',

  // ---- corp ----
  'corp.em.listener_off_short': 'المشغّلات متوقفة',
  'corp.em.rotate': 'تبديل أسرار كل الشاشات المشمولة',
  'corp.em.rotate_confirm': 'تحصل كل شاشة يشملها هذا التنبيه على سر جديد، فيتوقف أي سر عرفه فرع سابقًا عن العمل. يجب إعداد أنظمة الإنذار من جديد بورقة التركيب الجديدة.',
  'corp.em.rotated_one': 'سر جديد على شاشة واحدة.',
  'corp.em.rotated_other': 'أسرار جديدة على {n} شاشة.',
  'corp.em.rotated_two': 'أسرار جديدة على شاشتين.',
  'corp.em.rotated_few': 'أسرار جديدة على {n} شاشات.',
  'corp.em.delete_confirm': 'هل تريد حذف "{name}"؟ إذا كان ظاهرًا فسينتهي الآن.',
  'corp.em.deleted': 'تم حذف تنبيه الطوارئ.',
  'corp.em.playlist': 'قائمة التشغيل المعروضة',
  'corp.em.playlist_help': 'قائمة منشورة من المقر الرئيسي يمكن عرضها دون اتصال، ليظهر التنبيه حتى عند انقطاع الإنترنت.',
  'corp.em.no_playlist': 'انشر قائمة تشغيل في مساحة عمل المقر الرئيسي أولًا.',
  'corp.em.match': 'رمز التنبيه',
  'corp.em.clear_token': 'رمز الإنهاء (اختياري)',
  'corp.em.sources': 'القبول من',
  'corp.em.mode_until_short': 'حتى الإنهاء',
  'corp.em.lease_help': 'يبقى ما دام الإنذار يرسل، وبعده بهذا العدد من الثواني (5–300).',
  'corp.em.max_help': 'ينتهي بعد هذا العدد من الثواني على الأكثر (60–3600).',
  'corp.em.priority': 'الأولوية بين تنبيهات الطوارئ',
  'corp.em.priority_help': 'يسبق دائمًا كل مشغّلات الفروع. وبين تنبيهين للطوارئ الأولوية للرقم الأعلى.',
  'corp.em.no_scope': 'لا مكان بعد',
  'corp.em.device_warn': 'لا تصل تنبيهات طوارئ المقر الرئيسي إلى هذه الشاشة ما دامت المشغّلات الشرطية متوقفة.',
  'corp.em.locked_settings': 'يدير المقر الرئيسي إعدادات المشغّلات الشرطية على هذه الشاشة بسبب تنبيهات الطوارئ.',
  'corp.trig.policy_note_leased': 'على الشاشات التي تعرض قائمة المقر الرئيسي، ينتهي المشغّل الذي يتوقف مرسله بعد {n} من الدقائق.',
  'corp.trig.policy_note_off': 'لا تظهر مشغّلاتك على الشاشات التي تعرض قائمة المقر الرئيسي.',
  'corp.trig.hq_alerts_one': 'يوجد تنبيه طوارئ واحد للمقر الرئيسي في مساحة العمل هذه. أدره من',
  'corp.trig.hq_alerts_other': 'يوجد {n} تنبيه طوارئ للمقر الرئيسي في مساحة العمل هذه. أدرها من',
  'corp.trig.hq_alerts_two': 'يوجد تنبيها طوارئ للمقر الرئيسي في مساحة العمل هذه. أدرهما من',
  'corp.trig.hq_alerts_few': 'توجد {n} تنبيهات طوارئ للمقر الرئيسي في مساحة العمل هذه. أدرها من',
  'corp.trig.hq_title': 'تنبيهات طوارئ المقر الرئيسي على شاشاتك',
  'corp.trig.hq_help': 'تظهر فوق كل شيء على شاشاتك التي فُعّلت فيها المشغّلات الشرطية. لا يغيّرها إلا مسؤولو مؤسستك، ورموزها لا تظهر هنا.',
  'corp.store.heading': 'ما يعرضه المقر الرئيسي هنا',
  'corp.store.slots': 'مساحاتك المحلية',
  'corp.store.none': 'لا يعرض المقر الرئيسي شيئًا على شاشات مساحة العمل هذه.',
  'corp.store.no_slots': 'لا توجد في قائمة المقر الرئيسي مساحة لمحتواك.',
  'corp.store.on_screens_one': 'على شاشة واحدة من شاشاتك',
  'corp.store.on_screens_other': 'على {n} من شاشاتك',
  'corp.store.on_screens_two': 'على شاشتين من شاشاتك',
  'corp.store.slot_title': 'مساحتك "{slot}"',
  'corp.dev.from_slot': 'مساحتك "{slot}"',
  'corp.store.in_playlist': 'في قائمة المقر الرئيسي "{playlist}"',
  'corp.store.hq_says': 'يقول المقر الرئيسي:',
  'corp.store.empty_slot_fallback': 'لا يوجد شيء هنا بعد. تعرض شاشاتك {fallback} حتى تضيف شيئًا.',
  'corp.store.empty_slot_skip': 'لا يوجد شيء هنا بعد. يتم تخطي هذه المساحة حتى تضيف شيئًا.',
  'corp.store.notice_new': 'يعرض المقر الرئيسي الآن "{name}" على {n} من شاشاتك منذ {date}. الجداول المتوقفة مؤقتًا: {k}.',
  'corp.store.notice_dark': 'أطفأ المقر الرئيسي {n} من شاشاتك في {date}.',
  'corp.store.notice_limit_one': 'خفّض المقر الرئيسي "{slot}" إلى عنصر واحد. لا يُعرض محتواك حتى تزيل {k}.',
  'corp.store.notice_limit_other': 'خفّض المقر الرئيسي "{slot}" إلى {n} عنصر. لا يُعرض محتواك حتى تزيل {k}.',
  'corp.store.notice_limit_two': 'خفّض المقر الرئيسي "{slot}" إلى عنصرين. لا يُعرض محتواك حتى تزيل {k}.',
  'corp.store.notice_limit_few': 'خفّض المقر الرئيسي "{slot}" إلى {n} عناصر. لا يُعرض محتواك حتى تزيل {k}.',
  'corp.store.notice_limit_many': 'خفّض المقر الرئيسي "{slot}" إلى {n} عنصرًا. لا يُعرض محتواك حتى تزيل {k}.',
  'corp.store.notice_over_sec': 'لا يُعرض: مدة محتواك في "{slot}" ({level}) هي {sec} ث، والحد الذي يسمح به المقر الرئيسي {max} ث. ربما أصبح أحد الفيديوهات أطول.',
  'corp.store.fix': 'إصلاح',
  'corp.store.can_still': 'ما زال بإمكانك إعادة تشغيل هذه الشاشات وتغيير مستوى صوتها وتحديد أوقات للعناصر في مساحاتك.',
  'corp.slot.fill': 'ملء هذه المساحة',
  'corp.slot.add_level': 'إضافة محتوى لمستوى آخر',
  'corp.slot.fill_title': 'ملء "{slot}"',
  'corp.slot.which_level': 'لمن هذا المحتوى',
  'corp.slot.level_help': 'الخيار المعتاد هو الكل في مساحة العمل. المجموعة أو جدار الفيديو أو الشاشة التي لها محتوى خاص تتوقف عن اتباع محتوى مساحة العمل.',
  'corp.slot.has_content': 'فيها محتوى',
  'corp.slot.open_editor': 'فتح محرر المساحة',
  'corp.slot.remove_level': 'إزالة محتوى هذا المستوى',
  'corp.slot.remove_level_confirm_one': 'يعود {level} إلى محتوى المستوى التالي (أو احتياطي المقر الرئيسي). تتغير شاشة واحدة عند الإزالة.',
  'corp.slot.remove_level_confirm_other': 'يعود {level} إلى محتوى المستوى التالي (أو احتياطي المقر الرئيسي). تتغير {n} شاشة عند الإزالة.',
  'corp.slot.remove_level_confirm_two': 'يعود {level} إلى محتوى المستوى التالي (أو احتياطي المقر الرئيسي). تتغير شاشتان عند الإزالة.',
  'corp.slot.remove_level_confirm_few': 'يعود {level} إلى محتوى المستوى التالي (أو احتياطي المقر الرئيسي). تتغير {n} شاشات عند الإزالة.',
  'corp.slot.level_removed': 'تمت الإزالة. تتبع تلك الشاشات المستوى التالي الآن.',
  'corp.slot.which': 'أي مساحة؟',
  'corp.slot.add_title': 'إضافة إلى "{slot}"',
  'corp.slot.confirm_add_one': 'هل تريد الإضافة إلى "{slot}" لـ {level} (شاشة واحدة)؟',
  'corp.slot.confirm_add_other': 'هل تريد الإضافة إلى "{slot}" لـ {level} ({n} شاشة)؟',
  'corp.slot.confirm_add_two': 'هل تريد الإضافة إلى "{slot}" لـ {level} (شاشتان)؟',
  'corp.slot.confirm_add_few': 'هل تريد الإضافة إلى "{slot}" لـ {level} ({n} شاشات)؟',
  'corp.slot.confirm_add_new': 'لا يوجد شيء في "{slot}" بعد. هل تريد الإضافة للكل في مساحة العمل هذه أم لهذه الشاشة فقط؟',
  'corp.slot.add_for': 'إضافة لـ {level}',
  'corp.slot.add_for_ws': 'إضافة للكل',
  'corp.slot.only_this': 'هذه الشاشة فقط',
  'corp.slot.draft_note': 'يُضاف إلى مسودة مساحتك. انشر المساحة ليظهر على الشاشة.',
  'corp.slot.added_one': 'أُضيف إلى "{slot}" ({level}، شاشة واحدة). انشر مساحتك ليظهر.',
  'corp.slot.added_other': 'أُضيف إلى "{slot}" ({level}، {n} شاشة). انشر مساحتك ليظهر.',
  'corp.slot.added_two': 'أُضيف إلى "{slot}" ({level}، شاشتان). انشر مساحتك ليظهر.',
  'corp.slot.added_few': 'أُضيف إلى "{slot}" ({level}، {n} شاشات). انشر مساحتك ليظهر.',
  'corp.slot.give_own': 'إعطاء هذه الشاشة محتوى خاصًا',
  'corp.slot.give_own_confirm': 'تحصل هذه الشاشة على نسختها الخاصة من "{slot}" لتغييرها. لا تصلها تغييرات مجموعتها أو مساحة عملها حتى تعود إلى استخدام المحتوى المشترك.',
  'corp.slot.own_created': 'أصبح لهذه الشاشة محتوى خاص. غيّره ثم انشره.',
  'corp.slot.own_chip_here': 'لهذه الشاشة محتوى خاص في "{slot}"، فلا تصلها تغييرات مجموعتها أو مساحة عملها.',
  'corp.slot.use_shared': 'العودة إلى المحتوى المشترك',
  'corp.slot.use_shared_confirm': 'يُحذف محتوى هذه الشاشة الخاص بالمساحة، وتعود إلى عرض محتوى مجموعتها أو مساحة عملها (أو احتياطي المقر الرئيسي).',
  'corp.slot.meter_items_one': '{used} من عنصر واحد',
  'corp.slot.meter_items_other': '{used} من {n} عنصر',
  'corp.slot.meter_items_two': '{used} من عنصرين',
  'corp.slot.meter_items_few': '{used} من {n} عناصر',
  'corp.slot.meter_items_many': '{used} من {n} عنصرًا',
  'corp.slot.meter_sec': '{s} من {max} ث في الدورة',
  'corp.slot.loop_sec': '{s} ث في الدورة',
  'corp.slot.meter_note': 'تُحسب أيضًا العناصر المحددة لأوقات أخرى.',
  'corp.slot.video_len': '{len}، يُعرض حتى النهاية',
  'corp.slot.no_live': 'البث المباشر وYouTube والفيديوهات غير معروفة الطول ليست لها مدة ثابتة، فلا يمكن وضعها في مساحة محلية.',
  'corp.slot.no_video': 'لا يسمح المقر الرئيسي بالفيديو هنا.',
  'corp.slot.no_widgets': 'لا يسمح المقر الرئيسي بالأدوات هنا.',
  'corp.slot.over_limit': 'لا يُعرض هذا لأنه تجاوز حد المقر الرئيسي. أزل شيئًا ثم انشر.',
  'corp.fill.title': 'مساحتك "{slot}" في قائمة المقر الرئيسي "{playlist}"',
  'corp.fill.plays_on_one': 'تُعرض على شاشة واحدة',
  'corp.fill.plays_on_other': 'تُعرض على {n} شاشة',
  'corp.fill.plays_on_two': 'تُعرض على شاشتين',
  'corp.fill.plays_on_few': 'تُعرض على {n} شاشات',
  'corp.fill.preview': 'المعاينة مع دورة المقر الرئيسي',
  'corp.fill.never_published': 'لم تُنشر قط: تعرض شاشاتك احتياطي المقر الرئيسي لهذه المساحة (أو تتخطاها) حتى تنشر.',
  'corp.fill.preview_no_screen': 'لا تعرض أي شاشة هذا بعد. هذه دورة المقر الرئيسي ومسودتك في المساحة.',
  'corp.dev.plays_here': 'تُعرض هنا قائمة المقر الرئيسي "{name}" (محددة لـ {target})',
  'corp.dev.dark': 'أطفأ المقر الرئيسي هذه الشاشة (محدد لـ {target}). لا يعيد تشغيلها إلا مسؤولو مؤسستك.',
  'corp.dev.layout_hq': 'التخطيط: تخطيط المقر الرئيسي',
  'corp.dev.layout_full': 'التخطيط: ملء الشاشة',
  'corp.dev.change_in_corporate': 'التغيير من صفحة المقر الرئيسي',
  'corp.dev.loop_title': 'ما يُعرض هنا',
  'corp.dev.from_level': 'من: {level}',
  'corp.dev.empty_fallback': 'لا يوجد شيء هنا بعد. تعرض هذه الشاشة احتياطي المقر الرئيسي حتى تضيف شيئًا.',
  'corp.dev.unpublished': 'في مساحتك تغييرات لم تظهر على الشاشة بعد.',
  'corp.dev.never_published': 'لم يُنشر محتوى مساحتك بعد، فلا يظهر على الشاشة.',
  'corp.dev.control_locked': 'تعرض هذه الشاشة قائمة المقر الرئيسي "{name}"، فلا يمكن إلا لمسؤولي مؤسستك {action}. ما زال بإمكانك إعادة تشغيلها وتغيير مستوى صوتها.',
  'corp.ctl.set_server_url': 'نقلها إلى خادم آخر',
  'corp.ctl.shell': 'تنفيذ أوامر عليها',
  'corp.ctl.install_apk': 'تثبيت تطبيقات عليها',
  'corp.ctl.update': 'تحديث برامجها',
  'corp.ctl.launch': 'فتح تطبيقات عليها',
  'corp.ctl.kiosk_unlock': 'إلغاء قفلها',
  'corp.ctl.screen_off': 'إطفاؤها',
  'corp.ctl.shutdown': 'إيقاف تشغيلها',
  'corp.ctl.set_screen_timeout': 'تغيير مهلة انطفاء شاشتها',
  'corp.ctl.set_presence_sensor': "تغيير مستشعر الوجود الخاص بها",
  'corp.ctl.pip': 'عرض نافذة عائمة فوقها',
  'corp.ctl.block': 'حظرها',
  'corp.ctl.power': 'تحديد جدول طاقتها',
  'corp.ctl.other': 'فعل ذلك',
  'corp.group.badge': 'المقر الرئيسي: {name}',
  'corp.group.badge_tip': 'تُعرض قائمة المقر الرئيسي على هذه المجموعة (محددة لـ {target}).',
  'corp.group.partial_one': 'شاشة واحدة تعرض قائمة المقر الرئيسي',
  'corp.group.partial_other': '{n} شاشة تعرض قائمة المقر الرئيسي',
  'corp.group.partial_two': 'شاشتان تعرضان قائمة المقر الرئيسي',
  'corp.group.partial_few': '{n} شاشات تعرض قائمة المقر الرئيسي',
  'corp.group.sync_excluded_one': 'شاشة واحدة غير متزامنة لأن لمساحتها محتوى خاصًا',
  'corp.group.sync_excluded_other': '{n} شاشة غير متزامنة لأن لمساحاتها محتوى خاصًا',
  'corp.group.sync_excluded_two': 'شاشتان غير متزامنتين لأن لمساحتيهما محتوى خاصًا',
  'corp.group.sync_excluded_few': '{n} شاشات غير متزامنة لأن لمساحاتها محتوى خاصًا',
  'corp.group.why_detail': 'محددة لـ {target}.',
  'corp.group.cmd_locked': 'تعرض كل شاشات هذه المجموعة قائمة المقر الرئيسي "{name}"، فلا يمكن إلا لمسؤولي مؤسستك {action}.',
  'corp.group.cmd_refused_one': 'رفضته شاشة واحدة.',
  'corp.group.cmd_refused_other': 'رفضته {n} شاشة.',
  'corp.group.cmd_refused_two': 'رفضته شاشتان.',
  'corp.group.cmd_refused_few': 'رفضته {n} شاشات.',
  'corp.group.cmd_refused_why': 'تعرض هذه الشاشات قائمة المقر الرئيسي، فلا يرسله إلا مسؤولو مؤسستك.',
  'corp.wall.plays': 'تُعرض قائمة المقر الرئيسي "{name}" على هذا الجدار كله.',
  'corp.wall.dark': 'أطفأ المقر الرئيسي هذا الجدار.',
  'corp.wall.locked': 'يدير المقر الرئيسي تخطيط جدار الفيديو هذا.',
  'corp.wall.locked_detail': 'تُعرض قائمة المقر الرئيسي "{name}" على "{wall}" كله، لذا يدير مسؤولو مؤسستك تخطيطه وشاشاته وقائمته وحذفه، فأي تغيير قد يقسم الجدار.',
  'corp.sched.paused': 'متوقف مؤقتًا بسبب قائمة المقر الرئيسي',
  'corp.skipped.power_one': 'شاشة واحدة في هذه المجموعة تعرض قائمة المقر الرئيسي وتحتفظ بجدول طاقته.',
  'corp.skipped.power_other': '{n} شاشة في هذه المجموعة تعرض قائمة المقر الرئيسي وتحتفظ بجدول طاقته.',
  'corp.skipped.power_two': 'شاشتان في هذه المجموعة تعرضان قائمة المقر الرئيسي وتحتفظان بجدول طاقته.',
  'corp.skipped.power_few': '{n} شاشات في هذه المجموعة تعرض قائمة المقر الرئيسي وتحتفظ بجدول طاقته.',
  'corp.settings.title': 'محتوى المقر الرئيسي',
  'corp.settings.help': 'ينشئ المقر الرئيسي قوائم لا يمكن للفروع تغييرها، مع مساحات اختيارية تملؤها الفروع بمحتواها.',
  'corp.settings.toggle': 'استخدام قوائم المقر الرئيسي',
  'corp.settings.hq': 'مساحة عمل المقر الرئيسي',
  'corp.settings.hq_none': 'اختر مساحة عمل',

  // ---- pair_link ----
  'pair_link.choose_workspace': 'اختر مساحة عمل',

  // ---- corp ----
  'corp.settings.hq_create': 'إنشاء مساحة عمل للمقر الرئيسي',
  'corp.settings.hq_help': 'تُحفظ هنا قوائم المقر الرئيسي ووسائطها وتنبيهات الطوارئ. لا يمكن اختيار مساحات العمل المشارَكة مع خادم آخر.',
  'corp.settings.hq_locked_one': 'لا يمكن تغييرها ما دامت فيها قائمة واحدة للمقر الرئيسي.',
  'corp.settings.hq_locked_other': 'لا يمكن تغييرها ما دامت فيها {n} قائمة للمقر الرئيسي.',
  'corp.settings.hq_locked_two': 'لا يمكن تغييرها ما دامت فيها قائمتان للمقر الرئيسي.',
  'corp.settings.hq_locked_few': 'لا يمكن تغييرها ما دامت فيها {n} قوائم للمقر الرئيسي.',
  'corp.settings.authors': 'من يمكنه تعديل قوائم المقر الرئيسي',
  'corp.settings.authors_admins': 'مالكو المؤسسة ومسؤولوها',
  'corp.settings.authors_editors': '…والمحررون في مساحة عمل المقر الرئيسي',
  'corp.settings.store_shape': 'كيف نُظّمت فروعك؟ مساحة عمل لكل فرع تُبقي الفروع منفصلة. إذا كانت الفروع مجموعات داخل مساحة عمل واحدة، فكل من يستطيع تعديلها يستطيع تغيير محتوى مساحات كل المجموعات.',
  'corp.settings.store_triggers': 'مشغّلات الفروع على شاشات المقر الرئيسي',
  'corp.settings.policy_allow': 'إظهار مشغّلات الفروع',
  'corp.settings.policy_allow_help': 'يظهر مشغّل الفرع فوق قائمة المقر الرئيسي كما يظهر فوق أي قائمة. الفرع الذي يواصل الإرسال يستطيع تغطيتها ما شاء من الوقت.',
  'corp.settings.policy_leased': 'إنهاء المشغّلات العالقة بعد',
  'corp.settings.policy_leased_help': 'ينهي المشغّل الذي توقف مرسله. الفرع الذي يواصل الإرسال يستطيع إبقاءه.',
  'corp.settings.policy_off': 'عدم إظهار مشغّلات الفروع (الافتراضي)',
  'corp.settings.policy_off_help': 'لا يمكن لفرع تغطية قائمة المقر الرئيسي. كذلك لا تظهر تنبيهات الفروع نفسها، كإشعارات الإخلاء، على هذه الشاشات، فاستخدم لها تنبيه طوارئ. قبل أن تنتقل أي شاشة إلى المقر الرئيسي سترى المشغّلات التي ستتوقف عن الظهور.',
  'corp.settings.impact_limited': 'المشغّلات التي ستُحدّ: {k}، في مساحات العمل: {m}.',
  'corp.settings.impact_hidden': 'المشغّلات التي ستُخفى: {k}، في مساحات العمل: {m}.',
  'corp.settings.impact_ack': 'راجعت هذه القائمة',
  'corp.settings.impact_none': 'لا يتأثر أي مشغّل للفروع على شاشات المقر الرئيسي.',
  'corp.settings.impact_need_ack': 'حدد "راجعت هذه القائمة" أولًا.',
  'corp.settings.emergency_help': 'عند التفعيل يمكن لتنبيهات طوارئ المقر الرئيسي أن تظهر فوق كل شيء على أي شاشة فُعّلت فيها المشغّلات الشرطية، ولا يعود بإمكان الفروع تغيير إعداداتها على تلك الشاشات. عند الإيقاف لا تظهر أبدًا.',
  'corp.settings.emergency_on': 'تفعيل',
  'corp.settings.emergency_on_confirm': 'يمكن بعد ذلك لتنبيهات طوارئ المقر الرئيسي أن تظهر فوق كل شيء على كل شاشة مشمولة فُعّلت فيها المشغّلات الشرطية، ولا يعود بإمكان الفروع تغيير إعداداتها على تلك الشاشات.',
  'corp.settings.kill': 'إيقاف قوائم المقر الرئيسي',
  'corp.settings.kill_confirm': 'تعود كل شاشات الفروع إلى قوائمها فورًا. تُحفظ قوائم المقر الرئيسي وأماكن عرضها.',
  'corp.settings.nothing': 'لم يتغير شيء.',
  'corp.settings.saved_one': 'تم الحفظ. تغيّرت شاشة واحدة.',
  'corp.settings.saved_other': 'تم الحفظ. تغيّرت {n} شاشة.',
  'corp.settings.saved_two': 'تم الحفظ. تغيّرت شاشتان.',
  'corp.settings.saved_few': 'تم الحفظ. تغيّرت {n} شاشات.',
  'corp.err.CORPORATE_EMERGENCY': 'يدير تنبيهات الطوارئ مسؤولو مؤسستك، من المقر الرئيسي ← تنبيهات الطوارئ.',
  'corp.err.CORPORATE_WALL_SPLIT': 'سيقسم هذا جدار الفيديو "{wall}": تعرض بعض شاشاته قائمة المقر الرئيسي دون غيرها. غيّر الجدار كله معًا.',
  'corp.err.CORPORATE_MANDATED': 'تُعرض قائمة المقر الرئيسي هذه في عدة أماكن ({n}، الشاشات {screens}). أزلها من "مكان العرض" أولًا.',
  'corp.err.CORPORATE_TARGET_TAKEN': 'توجد قائمة للمقر الرئيسي على {target} بالفعل ("{name}"). غيّر ذلك التعيين بدلًا من هذا.',
  'corp.err.CORPORATE_MESH_UNSUPPORTED': '{workspace} مشارَكة مع خادم آخر. لا تعمل قوائم المقر الرئيسي بين الخوادم بعد.',
  'corp.err.CORPORATE_HQ_IN_USE': '"{workspace}" هي مساحة عمل المقر الرئيسي في مؤسستك، وتُعرض قوائمها على شاشات ({screens}). أزلها من "مكان العرض" أولًا.',
  'corp.err.CORPORATE_SLOT_FIELD': 'أضف المساحات من "إضافة مساحة محلية".',
  'corp.err.FILL_LIMIT': 'تجاوزت مساحتك "{slot}" حد المقر الرئيسي. أزل شيئًا ثم انشر من جديد.',
  'corp.err.FILL_FLAT': 'تتسع مساحتك للصور والفيديوهات والأدوات، لا لقوائم تشغيل أخرى.',
  'corp.err.FILL_LIVE': 'ليست لـ "{item}" مدة ثابتة (بث مباشر أو فيديو YouTube أو فيديو ويب لا يمكن قياسه)، فلا يمكن وضعه في مساحة محلية.',
  'corp.err.FILL_TYPE': 'لا يسمح المقر الرئيسي في المساحة "{slot}" إلا بـ {types}.',
  'corp.err.CORPORATE_SLOT_SWAP': 'لا يمكن تحويل المساحة إلى عنصر. أزل المساحة بدلًا من ذلك.',
  'corp.err.CORPORATE_SLOT_DUPLICATE': 'لا يمكن تكرار مساحة محلية. أضف مساحة أخرى بدلًا من ذلك.',
  'corp.err.CORPORATE_SLOT_REMOVE': 'استخدم "إزالة المساحة" لإخراج مساحة محلية من قائمة التشغيل.',
  'corp.err.CORPORATE_SLOT_SCHEDULE': 'حدد الأوقات لعناصر المساحة، لا للمساحة نفسها.',
  'corp.err.CORPORATE_SLOT_REPEAT': 'لا يمكن أن تتكرر المساحة المحلية بفاصل خاص بها. حدده لعناصر المقر الرئيسي بدلًا من ذلك.',
  'corp.err.CORPORATE_FILL_EXISTS': 'يوجد محتوى خاص بـ {label} في المساحة "{slot}" بالفعل. عدّله بدلًا من ذلك.',
  'corp.err.CORPORATE_FILL_SCOPE': 'هذه الشاشة أو المجموعة أو جدار الفيديو ليست في مساحة العمل هذه، أو لا تُعرض قائمة المقر الرئيسي عليها.',
  'corp.err.CORPORATE_EMERGENCY_OFF': 'تنبيهات الطوارئ متوقفة لمؤسستك. يمكن لمالك أو مسؤول تفعيلها من الإعدادات ← المؤسسة ← محتوى المقر الرئيسي.',
  'corp.err.CORPORATE_EMERGENCY_ACTIVE': '"{name}" ظاهر بالفعل. أنهِه أولًا أو انتظر انتهاءه.',
  'corp.err.CORPORATE_EMERGENCY_DISABLED': '"{name}" متوقف. فعّله قبل إطلاقه.',
  'corp.err.CORPORATE_STORE_TRIGGERS_IMPACT': 'يخفي هذا أو يحدّ من مشغّلات للفروع ({n}) على شاشات سيبدأ المقر الرئيسي إدارتها. راجع القائمة ثم أكّد.',
  'corp.err.CORPORATE_IMPACT_UNACKNOWLEDGED': 'يغيّر هذا مشغّلات للفروع ({n}) على شاشات تعرض قائمة المقر الرئيسي. راجع القائمة ثم أكّد.',

  // ---- trust ----
  'trust.platform.subtitle': 'ما يخزّنه هذا الخادم وأين وما يخرج منه، من إعداداته الفعلية',
  'trust.subtitle': 'أين توجد بياناتك، وما يخرج من هذا الخادم، وتصدير كامل',
  'trust.back_settings': 'العودة إلى الإعدادات',
  'trust.settings_link_desc': 'أين توجد بياناتك، وما يخرج من هذا الخادم، وتصدير كامل، وحذف مؤسستك.',
  'trust.org_intro': 'كل ما أدناه مأخوذ من إعدادات هذا الخادم الآن لصالح {name}. ليس وثيقة سياسات: إذا تغيّر إعداد تغيّرت هذه الصفحة.',
  'trust.org_admins_only': 'يظهر التقرير الكامل للتعامل مع البيانات لمالكي المؤسسة ومسؤوليها.',
  'trust.generated': 'أُنشئ {when}',
  'trust.residency.all_here': 'تبقى كل بياناتك على هذا الخادم',
  'trust.residency.all_here_desc': 'الوسائط وقاعدة البيانات على هذا الخادم (أو شبكته الخاصة)، ولا يوجد تكامل مفعّل يرسل بياناتك إلى مكان آخر.',
  'trust.residency.some_leaves': 'تخرج بعض البيانات من هذا الخادم',
  'trust.residency.because': 'بسبب: {list}. ستجد أدناه ما يرسله كل منها وإلى أين.',
  'trust.where.title': 'أين توجد البيانات',
  'trust.where.desc': 'قاعدة البيانات والوسائط المرفوعة، ومن قرر مكان حفظها.',
  'trust.storage.media': 'الوسائط المرفوعة',
  'trust.storage.region': 'المنطقة {region}',
  'trust.storage.bucket': 'الحاوية',
  'trust.storage.endpoint': 'عنوان خدمة التخزين',
  'trust.storage.set_by': 'حدده',
  'trust.storage.from_env': 'بيئة الخادم (القائم على الخادم)',
  'trust.storage.files': 'الملفات المخزّنة',
  'trust.storage.files_value': 'الملفات {n}، الحجم {size}',
  'trust.storage.local_dir': 'مجلد البيانات المحلي',
  'trust.storage.profiles': 'أماكن التخزين',
  'trust.storage.overrides': 'مساحات عمل لها تخزين خاص',
  'trust.storage.provider.local': 'قرص هذا الخادم',
  'trust.storage.provider.s3': 'تخزين كائنات متوافق مع S3',
  'trust.storage.provider.azure': 'Azure Blob Storage',
  'trust.storage.scope.instance': 'الخادم (الافتراضي العام)',
  'trust.storage.scope.organization': 'مؤسستك',
  'trust.storage.scope.workspace': 'مساحة عمل',
  'trust.db.title': 'قاعدة البيانات',
  'trust.db.value': 'SQLite، على قرص هذا الخادم',
  'trust.db.path': 'ملف قاعدة البيانات',
  'trust.enc.title': 'تشفير البيانات المخزّنة',
  'trust.enc.desc': 'تُشفَّر بيانات الاعتماد التي تدخلها (مفاتيح التخزين وأسرار التكامل وأسرار التحقق بخطوتين) قبل حفظها. لا يشفّر التطبيق الوسائط ولا ملف قاعدة البيانات، فاستخدم لها تشفير القرص.',
  'trust.enc.secrets': 'الأسرار المحفوظة',
  'trust.enc.secrets_value': 'AES-256-GCM، والمفتاح مشتق من سر الخادم',
  'trust.enc.passwords': 'كلمات المرور',
  'trust.enc.passwords_value': 'تجزئة bcrypt (لا تُحفظ كنص عادي أبدًا)',
  'trust.enc.tokens': 'رموز API',
  'trust.enc.tokens_value': 'تجزئة SHA-256 (تظهر مرة واحدة ولا تُحفظ أبدًا)',
  'trust.enc.media': 'الوسائط وقاعدة البيانات',
  'trust.enc.media_value': 'لا يشفّرها التطبيق',
  'trust.enc.columns': 'أنواع بيانات الاعتماد المشفّرة: {n} (من بنية قاعدة البيانات)',
  'trust.int.title': 'ما يخرج من هذا الخادم',
  'trust.int.desc': 'كل تكامل يمكنه إرسال شيء خارج هذا الخادم، وهل هو مفعّل الآن.',
  'trust.int.col.name': 'التكامل',
  'trust.int.col.data': 'بياناتك؟',
  'trust.int.col.to': 'يرسل إلى',
  'trust.int.customer_data': 'يرسل بياناتك',
  'trust.int.no_customer_data': 'لا بيانات للعملاء',
  'trust.int.hosts_configured': 'عناوين تحددها أنت',
  'trust.int.none_on': 'لا يوجد تكامل مفعّل يرسل بيانات خارج هذا الخادم.',
  'trust.int.off': 'غير مستخدمة: {n}',
  'trust.int.email.sends': 'عنوان المستلم والموضوع والرسالة (التنبيهات والدعوات واستعادة كلمات المرور).',
  'trust.int.stripe': 'Stripe (الفوترة)',
  'trust.int.stripe.sends': 'جهة اتصال الفوترة وتفاصيل الاشتراك.',
  'trust.int.ai_hosted': 'صور الذكاء الاصطناعي المستضافة',
  'trust.int.ai_hosted.sends': 'الوصف وحجم الصورة اللذان تطلبهما.',
  'trust.int.ai': 'مزوّد الذكاء الاصطناعي الخاص بك',
  'trust.int.ai.sends': 'الأوصاف ونصوص الشرائح، إلى خدمة الذكاء الاصطناعي التي ضبطتها مساحة العمل.',
  'trust.int.stock_media': 'وسائط مجانية جاهزة',
  'trust.int.stock_media.sends': 'كلمات البحث فقط، وينزّل الصورة أو الفيديو الذي تختاره.',
  'trust.int.telemetry.sends': 'معرّف تثبيت عشوائي والإصدار وعدد الشاشات، ولا شيء غير ذلك.',
  'trust.int.updates': 'البحث عن التحديثات',
  'trust.feature.updates': 'البحث عن التحديثات',
  'trust.int.updates.sends': 'يسأل سجل الصور عن أحدث إصدار. لا يرسل أي بيانات عن هذا الخادم.',
  'trust.int.template_catalog': 'مكتبة قوالب المجتمع',
  'trust.int.template_catalog.sends': 'تنزّل قائمة القوالب وحزمها. لا ترسل شيئًا.',
  'trust.int.sso': 'تسجيل الدخول الموحّد (OIDC)',
  'trust.int.sso.sends': 'تبادل تسجيل الدخول مع مزوّد الهوية لديك.',
  'trust.int.directory_sign_in': 'الدخول عبر الدليل (Active Directory / LDAP)',
  'trust.int.directory_sign_in.sends': 'بحث حساب الخدمة عن الشخص الذي يسجّل الدخول وكلمة مروره، عبر LDAPS أو StartTLS إلى دليلك.',
  'trust.int.storage': 'تخزين وسائط خارجي',
  'trust.int.storage.sends': 'وسائطك المرفوعة، إلى الحاوية المضبوطة.',
  'trust.int.mesh': 'الربط بخوادم ScreenTinker الأخرى',
  'trust.int.captions': 'تحويل الكلام إلى نص للترجمة المصاحبة',
  'trust.int.captions.sends': 'صوت الفيديو عندما يضغط أحد على "إنشاء الترجمة المصاحبة".',
  'trust.int.site_cache': 'أجهزة التخزين المؤقت على شبكتك',
  'trust.int.site_cache.sends': 'نسخ من الوسائط التي تعرضها شاشاتك في ذلك الموقع، مأخوذة من هذا الخادم.',
  'trust.int.migrate': 'الاستيراد من نظام لافتات آخر (جارٍ الآن)',
  'trust.int.migrate.sends': 'مفتاح API لذلك النظام، يُرسل إلى واجهته وحدها أثناء الاستيراد ويُحذف عند انتهائه.',
  'trust.int.mesh.sends': 'ما سُمح به للربط: الشاشات أو المحتوى أو الإحصاءات.',
  'trust.int.scale_out': 'الخادم الأساسي (التوسّع على عدة خوادم)',
  'trust.int.scale_out.sends': 'التغييرات على هذه النسخة المطابقة، وتُحوَّل إلى خادمها الأساسي.',
  'trust.int.live_video': 'ترحيل الفيديو المباشر (go2rtc)',
  'trust.int.live_video.sends': 'بث الكاميرات والشاشات المباشر، إلى خادم الترحيل الذي يديره القائم على الخادم.',
  'trust.int.plugins.sends': 'ما تطلبه أي إضافة موافق عليها، إلى العناوين التي تعلنها.',
  'trust.int.data_sources': 'مصادر البيانات (REST وCSV وRSS وSheets والتقاويم)',
  'trust.int.data_sources.sends': 'تجلب البيانات إلى هنا. لا ترسل إلا الطلب وبيانات الدخول التي أدخلتها.',
  'trust.int.pos_menus': 'قوائم Square وShopify',
  'trust.int.pos_menus.sends': 'تقرأ كتالوجك برمز الوصول الذي أدخلته.',
  'trust.int.weather.sends': 'موقع تقريبي (مُقرَّب) أو اسم مكان.',
  'trust.int.cap_feeds': 'خلاصات تنبيهات الطوارئ (CAP)',
  'trust.int.cap_feeds.sends': 'تجلب خلاصة التنبيهات. لا ترسل شيئًا.',
  'trust.int.social': 'خلاصات التواصل الاجتماعي',
  'trust.feature.social': 'خلاصات التواصل الاجتماعي',
  'trust.int.social.sends': 'تقرأ المنشورات برمز الحساب الذي ربطته.',
  'trust.int.rooms.sends': 'تقرأ تقاويم الغرف، ويُكتب فيها أي حجز يتم من الشاشة.',
  'trust.int.canva.sends': 'تستورد التصاميم التي تختارها. ترسل تبادل تسجيل الدخول.',
  'trust.int.m365': 'مجلدات Microsoft 365',
  'trust.int.m365.sends': 'تقرأ مجلدات SharePoint أو OneDrive التي تربطها.',
  'trust.int.gdrive': 'مجلدات Google Drive',
  'trust.int.gdrive.sends': 'تقرأ مجلدات Google Drive التي تشاركها مع حساب الخدمة.',
  'trust.int.immich': 'ألبومات Immich',
  'trust.int.immich.sends': 'تقرأ ألبومات Immich التي تزامنها، بمفتاح API المدخل لكل منها.',
  'trust.int.bi': 'لوحات تحليل البيانات (BI)',
  'trust.feature.bi': 'لوحات تحليل البيانات (BI)',

  // ---- bi ----
  'bi.title': 'لوحات تحليل البيانات (BI)',

  // ---- trust ----
  'trust.int.bi.sends': 'تقرأ اللوحات من Grafana أو Power BI أو Tableau.',
  'trust.int.alert_channels': 'قنوات التنبيه (Slack وTeams وPagerDuty وTelegram وWebhooks)',
  'trust.int.alert_channels.sends': 'اسم الشاشة والحدث ورابط، عندما تحتاج شاشة إلى انتباه.',
  'trust.int.automation': 'الأتمتة (Zapier وREST hooks)',
  'trust.int.automation.sends': 'الأحداث التي اشتركت فيها، موقّعة، إلى العنوان الذي حددته.',
  'trust.tel.desc': 'متوقفة ما لم يفعّلها القائم على الخادم. تظهر البيانات المرسلة نفسها ضمن المنصة، النظام.',
  'trust.tel.unasked': 'متوقفة (لم تُفعَّل قط)',
  'trust.tel.fields': 'الحقول المرسلة',
  'trust.ret.title': 'مدة الاحتفاظ بالبيانات',
  'trust.ret.desc': 'تُحذف السجلات الأقدم تلقائيًا.',
  'trust.ret.days': '{n} من الأيام',
  'trust.ret.hours': '{n} من الساعات',
  'trust.ret.keep': 'يُحتفظ بأحدث {n}',
  'trust.ret.audit_log': 'سجل التدقيق',
  'trust.ret.proof_of_play': 'إثبات العرض',

  // ---- imp ----
  'imp.cat.proof_of_play': 'إثبات العرض',

  // ---- trust ----
  'trust.ret.device_status_log': 'سجل اتصال الشاشات وانقطاعها',
  'trust.ret.device_telemetry': 'قراءات حالة الشاشات',
  'trust.ret.screenshots': 'لقطات الشاشة (لكل شاشة)',
  'trust.ret.revisions': 'سجل الإصدارات (لكل عنصر)',
  'trust.ret.usage': 'سجلات الاستخدام اليومي',
  'trust.ret.outbound_ledger': 'سجل الاتصالات الصادرة',
  'trust.ret.exports': 'تنزيلات التصدير',
  'trust.ret.upgrade_snapshots': 'لقطات قاعدة البيانات قبل الترقيات',
  'trust.ret.org_deletion_grace': 'مهلة السماح قبل حذف المؤسسة',
  'trust.bak.title': 'النسخ الاحتياطية',
  'trust.bak.desc': 'ما يحتفظ به الخادم من نفسه. وما زاد على ذلك فهو من النسخ الاحتياطي للقائم على الخادم.',
  'trust.bak.snapshots': 'قبل كل ترقية',
  'trust.bak.snapshots_value': 'لقطة من قاعدة البيانات، ويُحتفظ بأحدث {keep} (الموجود {present})',
  'trust.bak.latest': 'أحدث لقطة',
  'trust.bak.dir': 'مجلد اللقطات',
  'trust.bak.offsite': 'نسخ في أماكن أخرى',
  'trust.bak.offsite_value': 'لا ينشئ التطبيق أيًا منها',
  'trust.id.title': 'أمان تسجيل الدخول',
  'trust.id.desc': 'كيف يسجّل الأشخاص الدخول، وكم منهم يستخدم عامل تحقق ثانيًا.',
  'trust.id.mfa': 'التحقق بخطوتين',
  'trust.id.mfa_value': '{n} من {total} من الأشخاص',
  'trust.id.totp': 'تطبيق المصادقة',
  'trust.id.count_people': 'الأشخاص: {n}',
  'trust.id.sso_value': 'المزوّدون: {n}',
  'trust.id.sso_only': 'تسجيل الدخول الموحّد إلزامي',
  'trust.id.scim': 'الإضافة التلقائية للمستخدمين (SCIM)',
  'trust.id.scim_on': 'مفعّلة (الرموز النشطة: {n})',
  'trust.out.title': 'الاتصالات الصادرة',
  'trust.out.desc_org': 'كل عنوان خارجي اتصل به هذا الخادم لصالح مؤسستك، والميزة التي سببته. أسماء المضيفين فقط، دون العناوين الكاملة أو الاستعلامات أو المحتوى أبدًا.',
  'trust.out.desc_instance': 'كل عنوان خارجي اتصل به هذا الخادم حسب الميزة. يُسجَّل في طبقة HTTP للخادم فيشمل طلبات المكتبات. أسماء المضيفين فقط.',
  'trust.out.summary': 'المضيفون {hosts}، منهم على الإنترنت {internet}',
  'trust.out.col.host': 'المضيف',
  'trust.out.col.feature': 'الميزة',
  'trust.out.col.data': 'البيانات (المعلنة)',
  'trust.out.col.last': 'آخر اتصال',
  'trust.out.none': 'لم يتم الاتصال بأي مضيف خارجي في هذه الفترة.',
  'trust.out.note': 'حجم البيانات هو ما أعلنته الطلبات والردود (Content-Length)، فقد يظهر أقل من الفعلي للردود المتدفقة.',
  'trust.out.scope.internet': 'الإنترنت',
  'trust.out.scope.private': 'شبكة خاصة',
  'trust.out.scope.socket': 'مقبس محلي',
  'trust.feature.stripe': 'الفوترة (Stripe)',
  'trust.feature.ai': 'الذكاء الاصطناعي (مزوّدك)',
  'trust.feature.ai_hosted': 'الذكاء الاصطناعي المستضاف',
  'trust.feature.stock_media': 'وسائط جاهزة',
  'trust.feature.remote_media': 'محتوى الويب وروابط الوسائط',
  'trust.feature.data_sources': 'مصادر البيانات',

  // ---- imp ----
  'imp.cat.data_sources': 'مصادر البيانات',

  // ---- trust ----
  'trust.feature.pos_menus': 'قوائم Square / Shopify',
  'trust.feature.cap_feeds': 'خلاصات تنبيهات الطوارئ',
  'trust.feature.m365': 'Microsoft 365',
  'trust.feature.gdrive': 'Google Drive',
  'trust.feature.immich': 'Immich',
  'trust.feature.alert_channels': 'قنوات التنبيه',
  'trust.feature.automation': 'الأتمتة',

  // ---- imp ----
  'imp.cat.automation': 'الأتمتة',

  // ---- trust ----
  'trust.feature.directory_sign_in': 'الدخول عبر الدليل (LDAP)',
  'trust.feature.mesh': 'الربط بين الخوادم',
  'trust.feature.site_cache': 'أجهزة التخزين المؤقت للموقع',
  'trust.feature.captions': 'الترجمة المصاحبة (تحويل الكلام إلى نص)',
  'trust.feature.migrate': 'الاستيراد من نظام لافتات آخر',
  'trust.feature.scale_out': 'الخادم الأساسي للتوسّع',
  'trust.feature.template_catalog': 'مكتبة القوالب',
  'trust.feature.mcp': 'أدوات مساعد الذكاء الاصطناعي (هذا الخادم)',
  'trust.feature.unattributed': 'غير منسوب',
  'trust.exp.title': 'تصدير كل شيء',
  'trust.exp.desc': 'نسخة كاملة بصيغة zip: الوسائط وقوائم التشغيل والجداول والتخطيطات واللافتات والأدوات وإعدادات مصادر البيانات (دون الأسرار) والشاشات والأعضاء والأدوار وسجل التدقيق والإعدادات، مع ملف وصف يمكن قراءته آليًا. تُجهَّز في الخلفية ويظهر رابط التنزيل هنا.',
  'trust.exp.personal_desc': 'نسخة من بيانات حسابك: ملفك الشخصي وعضوياتك وطرق دخولك (دون الأسرار) ونشاطك وما أنشأته.',
  'trust.exp.org': 'تصدير المؤسسة',
  'trust.exp.mine': 'تصدير بياناتي',
  'trust.exp.limits': 'عدد مرات التصدير في اليوم: {n} كحد أقصى. يُحتفظ بالملف الجاهز {hours} من الساعات، ويعمل كل رابط تنزيل {minutes} من الدقائق.',
  'trust.exp.col.what': 'التصدير',
  'trust.exp.col.requested': 'وقت الطلب',
  'trust.exp.kind_user': 'بياناتي',
  'trust.exp.until': 'متاح حتى {when}',
  'trust.exp.started': 'بدأ التصدير. سيظهر هنا عندما يصبح جاهزًا.',
  'trust.err.busy': 'يجري تجهيز تصدير بالفعل.',
  'trust.err.daily_limit': 'بلغت حد التصدير اليومي. حاول غدًا.',
  'trust.err.confirm_mismatch': 'اكتب اسم المؤسسة كما هو تمامًا للتأكيد.',
  'trust.err.already_scheduled': 'حذف هذه المؤسسة مجدول بالفعل.',
  'trust.err.subscription_active': 'ألغِ اشتراك المؤسسة قبل حذفها.',
  'trust.err.not_ready': 'هذا التصدير غير متاح.',
  'trust.del.title': 'حذف كل شيء',
  'trust.del.desc': 'يحذف المؤسسة وكل ما فيها من مساحات عمل وشاشات وقوائم تشغيل ووسائط وإعدادات. لا يُحذف شيء قبل مرور {days} من الأيام، ويمكن لأي مالك الإلغاء حتى ذلك الحين. لا تُحذف حسابات الأشخاص، لكنهم يفقدون الوصول إلى هذه المؤسسة.',
  'trust.del.button': 'حذف هذه المؤسسة',
  'trust.del.owner_only': 'لا يحذف المؤسسة إلا مالكها.',
  'trust.del.confirm_title': 'هل تريد حذف المؤسسة وكل بياناتها؟',
  'trust.del.confirm_body': 'ستُحذف كل بيانات {name} نهائيًا بعد {days} من الأيام. تصل الآن رسالة إلى كل المالكين والمسؤولين.',
  'trust.del.confirm_export': 'صدّر كل شيء أولًا إن كنت قد تحتاجه: لا يمكن التراجع عن الحذف بعد تنفيذه.',
  'trust.del.confirm_button': 'جدولة الحذف',
  'trust.del.done': 'تمت جدولة الحذف. يمكنك إلغاؤه حتى تنتهي مهلة السماح.',
  'trust.del.scheduled': 'ستُحذف هذه المؤسسة بعد {when}',
  'trust.del.scheduled_desc': 'ستُزال كل مساحات العمل والشاشات وقوائم التشغيل والوسائط والإعدادات. يمكن لمالك الإلغاء حتى ذلك الحين.',
  'trust.del.cancel': 'إلغاء الحذف',
  'trust.del.cancelled': 'تم إلغاء الحذف.',
  'trust.pub.title': 'كيف تتعامل هذه الخدمة مع بياناتك',
  'trust.pub.subtitle': 'من إعدادات الخادم الفعلية.',
  'trust.pub.print': 'طباعة',
  'trust.pub.unavailable': 'هذه الصفحة غير متاحة.',
  'trust.pub.leaves_list': 'هذه ترسل بيانات خارج الخادم:',
  'trust.pub.third_parties': 'خدمات الأطراف الخارجية المستخدمة',
  'trust.pub.org_integrations': 'يمكن لكل مؤسسة أيضًا ربط تكاملاتها (مصادر البيانات وقنوات التنبيه وتسجيل الدخول الموحّد)، ويرى مسؤولوها القائمة الكاملة في الإعدادات، البيانات والخصوصية.',
  'trust.pub.tel_on': 'تُشارَك إحصاءات تثبيت مجهولة الهوية: {fields}.',
  'trust.pub.tel_off': 'لا تُشارَك أي إحصاءات.',
  'trust.pub.snapshots': 'لقطة من قاعدة البيانات قبل كل ترقية، ويُحتفظ بأحدث {n}',
  'trust.pub.id_passkeys': 'مفاتيح المرور مدعومة',
  'trust.pub.id_totp': 'التحقق بخطوتين بتطبيق مصادقة مدعوم',
  'trust.pub.id_sso': 'يمكن للمؤسسات إلزام تسجيل الدخول الموحّد (OIDC أو SAML)',
  'trust.pub.id_scim': 'إضافة المستخدمين تلقائيًا عبر SCIM متاحة',
  'trust.pub.footer': 'أُنشئ {when}. كل معلومة في هذه الصفحة مأخوذة من إعدادات الخادم في تلك اللحظة.',
  'trust.pub.title_admin': 'الصفحة العامة للتعامل مع البيانات',
  'trust.pub.toggle': 'نشر صفحة عامة للتعامل مع البيانات على ‎/trust',
  'trust.pub.desc': 'متوقفة افتراضيًا. تعرض معلومات غير حساسة فقط (دون أسماء مضيفين أو حاويات أو مسارات أو إصدار أو أعداد)، ويمكن طباعتها لإجراءات الشراء. عاينها أدناه.',
  'trust.pub.open': 'فتح ‎/trust',
  'trust.pub.preview': 'ما تنشره الصفحة',
  'trust.feature.news_feeds': 'خلاصات الأخبار',
  'trust.int.news_feeds': 'خلاصات الأخبار',
  'trust.int.news_feeds.sends': 'تجلب كل خلاصة (أو صفحة أخبار) تحددها أداة الأخبار. لا ترسل شيئًا، وتقرأ الشاشات العناوين من هذا الخادم.',

  // ---- a11y ----
  'a11y.intro': 'نصوص قد تصعب قراءتها، وفيديوهات تومض، وفيديوهات بلا ترجمة مصاحبة. الأسوأ أولًا مع طرق الإصلاح.',
  'a11y.unavailable': 'تقرير إمكانية الوصول غير متاح هنا.',
  'a11y.tile.errors': 'الأخطاء',
  'a11y.tile.warnings': 'التحذيرات',
  'a11y.tile.notes': 'تعذّر فحصها',
  'a11y.tile.pending': 'ما زال قيد الفحص',
  'a11y.assumes': 'يُفحص حجم النص لشاشة قياسها {size} بوصة تُشاهد من مسافة {distance} م، ما لم يكن للشاشة إعداد خاص أدناه.',
  'a11y.policy_on': 'النشر مع وجود أخطاء إمكانية الوصول ممنوع في مساحة العمل هذه.',
  'a11y.nothing': 'لا شيء يحتاج إلى إصلاح. كل ما يمكننا فحصه سهل القراءة وآمن العرض.',
  'a11y.notes_one': 'أمر واحد تعذّر فحصه',
  'a11y.notes_other': 'أمور تعذّر فحصها: {n}',
  'a11y.notes_help': 'هذه ليست أخطاء. تعذّر قياسها تلقائيًا، فتحقق منها على شاشة.',
  'a11y.on_screens_one': 'على شاشة واحدة',
  'a11y.on_screens_other': 'على {n} شاشة',
  'a11y.on_screens_two': 'على شاشتين',
  'a11y.on_screens_few': 'على {n} شاشات',
  'a11y.type.content': 'الوسائط',

  // ---- imp ----
  'imp.cat.content': 'الوسائط',

  // ---- a11y ----
  'a11y.type.slide_deck': 'الشرائح',
  'a11y.sev.warning': 'تحذير',
  'a11y.sev.note': 'ملاحظة',
  'a11y.part.time': 'الوقت',

  // ---- player_debug ----
  'player_debug.col_time': 'الوقت',

  // ---- a11y ----
  'a11y.part.location': 'اسم المكان',
  'a11y.part.ticker': 'نص الشريط المتحرك',
  'a11y.part.section': 'عناوين الأقسام',
  'a11y.part.tag': 'التسميات',
  'a11y.part.entries': 'السجلات',
  'a11y.why.contrast': 'تصعب قراءة هذا النص على خلفيته: التباين {ratio}:1 والمطلوب {need}:1 على الأقل.',
  'a11y.why.contrast_image': 'تصعب قراءة النص فوق الصورة في بعض المواضع: ينخفض التباين إلى {ratio}:1 والمطلوب {need}:1 على الأقل.',
  'a11y.why.unverified_video': 'هذا النص فوق فيديو متحرك، فلا يمكن فحص تباينه.',
  'a11y.why.unverified_image': 'هذا النص فوق صورة تعذّر قياسها، فلا يمكن فحص تباينه.',
  'a11y.why.unverified_pending': 'ما زال قياس الصورة خلف هذا النص جاريًا.',
  'a11y.why.unverified_transparent': 'خلفيته شفافة، فما يقع خلفه هو ما يحدد سهولة قراءته.',
  'a11y.why.text_small': 'قد يكون هذا النص أصغر من أن يُقرأ من مسافة {distance} م: ارتفاع الحروف الكبيرة نحو {cap} مم على الشاشة، والمطلوب نحو {min} مم.',
  'a11y.why.flashing': 'يومض {n} مرات في الثانية (عند الثانية {at} تقريبًا). أكثر من 3 ومضات في الثانية قد يسبب نوبات صرع.',
  'a11y.why.red_flashing': 'يومض بلون أحمر ساطع {n} مرات في الثانية (عند الثانية {at} تقريبًا). الوميض الأحمر هو الأكثر تسببًا في نوبات الصرع.',
  'a11y.why.flash_partial': 'فُحص الوميض في أول {sec} ث فقط.',
  'a11y.why.no_captions': 'في هذا الفيديو صوت بلا ترجمة مصاحبة، فيفوت من لا يسمعون ما يُقال فيه.',
  'a11y.why.youtube_captions_off': 'الترجمة المصاحبة في YouTube متوقفة لهذا الفيديو.',
  'a11y.why.media_pending': 'ما زال فحص الوميض والترجمة المصاحبة جاريًا.',
  'a11y.why.media_remote': 'يُعرض هذا من رابط، فلا يمكن فحصه هنا.',
  'a11y.why.media_not_local': 'هذا الملف غير محفوظ على هذا الخادم، فلم يمكن فحصه.',
  'a11y.why.media_unreadable': 'تعذّرت قراءة هذا الملف لفحصه.',
  'a11y.why.text_in_image': 'يبدو أن معظم هذه الصورة كلمات. لا يمكننا قراءة الكلمات داخل الصور.',
  'a11y.why.unverifiable': 'لا يمكن فحص النص في هذه الأداة تلقائيًا.',
  'a11y.how.contrast': 'استخدم {color} لهذا النص: اللون نفسه لكنه أسهل قراءة.',
  'a11y.how.contrast_plain': 'استخدم لون نص أغمق أو أفتح، أو خلفية مختلفة.',
  'a11y.how.contrast_image': 'عتّم الصورة (تعتيم الصورة) أو ضع لوحة بلون ثابت خلف النص.',
  'a11y.how.unverified': 'انظر إليه على شاشة، أو ضع لوحة بلون ثابت خلف النص.',
  'a11y.how.text_small': 'كبّره نحو {scale}×، أو قلّل الكلمات، أو حدد مسافة المشاهدة الفعلية للشاشة.',
  'a11y.how.text_small_plain': 'كبّر النص أو قلّل الكلمات.',
  'a11y.how.flashing': 'عدّل الفيديو لإبطاء الوميض أو إزالته، أو أزله من الشاشات.',
  'a11y.how.no_captions': 'أنشئ ترجمة مصاحبة، أو أضف ملف ترجمة ‎.vtt إلى الفيديو من الوسائط.',
  'a11y.how.youtube_captions_off': 'فعّل الترجمة المصاحبة لهذا العنصر.',
  'a11y.how.text_in_image': 'تأكد من أن الكلمات كبيرة وواضحة، أو أنشئها كلافتة ليمكن فحصها.',
  'a11y.act.use_color': 'استخدام اللون المقترح',
  'a11y.sign.use_suggested': 'استخدام اللون المقترح',
  'a11y.act.dim': 'تعتيم الصورة',
  'a11y.act.youtube_captions': 'تفعيل الترجمة المصاحبة',
  'a11y.act.generate_captions': 'إنشاء الترجمة المصاحبة',
  'a11y.act.edit_captions': 'تعديل الترجمة المصاحبة',
  'a11y.fix.gone': 'تغيّر هذا منذ الفحص. أعد تحميل الصفحة وحاول من جديد.',
  'a11y.fix.saved': 'تم الإصلاح والحفظ.',
  'a11y.fix.published': 'تم الإصلاح والنشر على الشاشات.',
  'a11y.fix.saved_not_published': 'تم الإصلاح والحفظ دون نشر: {reason}',
  'a11y.fix.review': 'تم الإصلاح. التغيير بانتظار المراجعة.',
  'a11y.fix.saved_live': 'تم الإصلاح.',
  'a11y.set.distance': 'مسافة المشاهدة المعتادة (بالمتر)',
  'a11y.set.size': 'حجم الشاشة المعتاد (القطر بالبوصة)',
  'a11y.set.block': 'منع النشر عند وجود أخطاء إمكانية الوصول',
  'a11y.set.help': 'مسافة المشاهدة هي بُعد معظم الناس عن الشاشات عند قراءتها. المنع متوقف افتراضيًا: عندها يُحذَّر الناشر قبل النشر ويمكنه المتابعة.',
  'a11y.set.distance_short': 'المسافة (م)',
  'a11y.set.size_short': 'الحجم (بوصة)',
  'a11y.screens_help': 'اترك الحقل فارغًا لاستخدام إعداد مساحة العمل. يُستخدم تلقائيًا حجم الشاشة التي تُبلغ عن حجمها.',
  'a11y.edid': 'تُبلغ عن {size} بوصة',
  'a11y.gate.title': 'قبل النشر',
  'a11y.gate.blocked_title': 'لم يُنشر',
  'a11y.gate.lead_counts': 'قد تكون بعض الأشياء صعبة القراءة أو غير آمنة للعرض ({errors}، {warnings}).',
  'a11y.gate.n_errors_one': 'خطأ واحد',
  'a11y.gate.n_errors_other': '{n} خطأ',
  'a11y.gate.n_errors_two': 'خطآن',
  'a11y.gate.n_errors_few': '{n} أخطاء',
  'a11y.gate.n_warnings_one': 'تحذير واحد',
  'a11y.gate.n_warnings_other': '{n} تحذير',
  'a11y.gate.n_warnings_two': 'تحذيران',
  'a11y.gate.n_warnings_few': '{n} تحذيرات',
  'a11y.gate.n_warnings_many': '{n} تحذيرًا',
  'a11y.gate.blocked': 'لا تنشر مساحة العمل هذه مع وجود أخطاء إمكانية الوصول. أصلحها أولًا.',
  'a11y.gate.pending': 'ما زال فحص الوميض جاريًا لفيديو هنا. حاول بعد دقيقة.',
  'a11y.gate.more_one': 'وواحد آخر.',
  'a11y.gate.more_other': 'و{n} غيرها.',
  'a11y.gate.open_report': 'عرض كل شيء في إمكانية الوصول',
  'a11y.gate.fix_first': 'العودة والإصلاح',
  'a11y.gate.publish_anyway': 'النشر على أي حال',
  'a11y.gate.cancelled': 'لم يُنشر بعد: أصلح مشكلات إمكانية الوصول أولًا، أو اختر "النشر على أي حال".',
  'a11y.badge.errors_one': 'خطأ واحد في إمكانية الوصول',
  'a11y.badge.errors_other': '{n} خطأ في إمكانية الوصول',
  'a11y.badge.errors_two': 'خطآن في إمكانية الوصول',
  'a11y.badge.errors_few': '{n} أخطاء في إمكانية الوصول',
  'a11y.badge.warnings_one': 'تحذير واحد في إمكانية الوصول',
  'a11y.badge.warnings_other': '{n} تحذير في إمكانية الوصول',
  'a11y.badge.warnings_two': 'تحذيران في إمكانية الوصول',
  'a11y.badge.warnings_few': '{n} تحذيرات في إمكانية الوصول',
  'a11y.badge.warnings_many': '{n} تحذيرًا في إمكانية الوصول',
  'a11y.badge.short_error': 'صعب القراءة',
  'a11y.badge.short_warning': 'تحقق من سهولة القراءة',
  'a11y.captions.title': 'الترجمة المصاحبة',
  'a11y.captions.edit_title': 'الترجمة المصاحبة',

  // ---- ai_guide ----
  'ai_guide.feature.speech': 'الترجمة المصاحبة',

  // ---- a11y ----
  'a11y.captions.on': 'تُنشئ الترجمة المصاحبة خدمةُ تحويل الكلام إلى نص على {host}.',
  'a11y.captions.off': 'إنشاء الترجمة المصاحبة متوقف: لم تُضبط خدمة تحويل الكلام إلى نص لمساحة العمل هذه.',
  'a11y.captions.privacy': 'عند إنشاء ترجمة مصاحبة يُرسل صوت الفيديو فقط، وإلى تلك الخدمة وحدها. لا يُرسل شيء حتى يضبط مسؤول خدمة.',
  'a11y.captions.settings_btn': 'إعدادات تحويل الكلام إلى نص',
  'a11y.captions.not_set': 'يحتاج إنشاء الترجمة المصاحبة إلى خدمة تحويل الكلام إلى نص. اطلب من مسؤول مساحة العمل ضبطها في إعدادات الذكاء الاصطناعي.',
  'a11y.captions.not_set_admin': 'اضبط أدناه خدمة تحويل الكلام إلى نص لإنشاء الترجمة المصاحبة.',
  'a11y.captions.working': 'جارٍ إنشاء الترجمة المصاحبة…',
  'a11y.captions.started': 'جارٍ إنشاء الترجمة المصاحبة. قد يستغرق ذلك بضع دقائق.',
  'a11y.captions.done': 'أُضيفت الترجمة المصاحبة. راجعها وصحّح أي أخطاء.',
  'a11y.captions.failed': 'تعذّر إنشاء الترجمة المصاحبة.',
  'a11y.captions.failed_reason': 'تعذّر إنشاء الترجمة المصاحبة: {reason}',
  'a11y.captions.edit_help': 'كل مقطع هو سطر توقيت (البداية --> النهاية) تليه كلماته. صحّح الكلمات وأبقِ أسطر التوقيت.',
  'a11y.captions.saved': 'تم حفظ الترجمة المصاحبة.',
  'a11y.captions.save_failed': 'تعذّر حفظ الترجمة المصاحبة.',
  'a11y.stt.title': 'تحويل الكلام إلى نص (الترجمة المصاحبة)',
  'a11y.stt.desc': 'يُستخدم لإنشاء الترجمة المصاحبة. أي خدمة ‎/audio/transcriptions متوافقة مع OpenAI: ‏OpenAI نفسها أو خادم Whisper محلي (faster-whisper-server أو whisper.cpp أو LocalAI).',
  'a11y.stt.base_url': 'العنوان الأساسي لتحويل الكلام إلى نص',
  'a11y.stt.model': 'نموذج تحويل الكلام إلى نص',
  'a11y.stt.key': 'مفتاح API لتحويل الكلام إلى نص',
  'a11y.stt.key_placeholder': 'اختياري للخادم المحلي',
  'a11y.stt.privacy': 'يُرسل صوت الفيديو فقط، وعندما يضغط أحد على "إنشاء الترجمة المصاحبة" فقط. اترك العنوان فارغًا لإيقاف الميزة.',
  'a11y.sign.hard_to_read': 'قد تصعب قراءة هذا النص، جرّب اللون المقترح.',
  'a11y.sign.too_small': 'قد تكون بعض الكلمات أصغر من أن تُقرأ من مسافة {distance} م. تقليل الكلمات يكبّر الحروف.',
  'a11y.why.no_captions_optional': 'في هذا الفيديو صوت بلا ترجمة مصاحبة. لا بأس بذلك ما دام يُعرض صامتًا كمعظم اللافتات، أما مع الصوت فيفوت من لا يسمعون ما يُقال فيه.',

  // ---- accept ----
  'accept.success': 'انضممت إلى {name}',
  'accept.already_member': 'أنت عضو في {name} بالفعل',
  'accept.error.not_found': 'لم تعد الدعوة صالحة',
  'accept.error.expired': 'انتهت صلاحية هذه الدعوة. اطلب دعوة جديدة من المسؤول',
  'accept.error.wrong_account': 'هذه الدعوة لبريد إلكتروني آخر. سجّل الخروج ثم ادخل بالحساب الصحيح.',
  'accept.error.generic': 'تعذّر قبول الدعوة. حاول من جديد أو تواصل مع المسؤول.',

  // ---- account_delete ----
  'account_delete.title': 'حذف حسابي',
  'account_delete.menu': 'حذف حسابي',
  'account_delete.submit': 'حذف حسابي',
  'account_delete.page_subtitle': 'حسابك والبيانات التي تخصه وحده',
  'account_delete.intro': 'احذف حسابك والبيانات التي تخصه وحده نهائيًا. لا يمكن التراجع عن ذلك.',
  'account_delete.will_delete': 'ما يُحذف',
  'account_delete.item_account': 'حسابك: البريد والاسم وبيانات الدخول وإعدادات التحقق بخطوتين ومفاتيح المرور والتفضيلات ورموز API. يُسجَّل خروجك من كل مكان.',
  'account_delete.item_org': 'المؤسسة {name} التي لا أعضاء آخرين فيها: مساحات العمل {workspaces}، الشاشات {screens}، الملفات المرفوعة {content}، قوائم التشغيل {playlists}، وكل ما فيها.',
  'account_delete.not_deleted': 'ما لا يُحذف',
  'account_delete.item_other_orgs': 'عملك في المؤسسات الأخرى التي تنتمي إليها ({n}). هو ملك لها ويبقى، ويُزال اسمك منه.',
  'account_delete.item_audit': 'سطر في سجل التدقيق يفيد بحذف حساب، ولا يذكره إلا بمعرّفه الداخلي.',
  'account_delete.backups': 'تبقى نسخ في النسخ الاحتياطية حتى تنتهي مدتها.',
  'account_delete.more_link': 'ما الذي يُحذف، ومدة بقائه في النسخ الاحتياطية',
  'account_delete.sub_title': 'اشتراك نشط.',
  'account_delete.sub_warning': 'يُلغى فورًا عند حذف حسابك، ولن يُحصَّل منك شيء بعد ذلك.',
  'account_delete.blocked_last_admin': 'أنت مسؤول المنصة الوحيد على هذا الخادم. اجعل حسابًا آخر مسؤولًا للمنصة أولًا (المنصة، المستخدمون)، وإلا فلن يتمكن أحد من إدارة الخادم بعدك.',
  'account_delete.handover.title': 'نقل مؤسسة إلى شخص آخر',
  'account_delete.handover.button': 'تعيين كمالك',
  'account_delete.handover.nobody': 'لا يوجد فيها من يمكن تعيينه مالكًا بعد.',
  'account_delete.handover.confirm': 'هل تريد تعيين {who} مالكًا لـ {org}؟ ستبقى فيها كمسؤول للمؤسسة.',
  'account_delete.handover.confirm_plan': 'هل تريد نقلها على أي حال؟',
  'account_delete.handover.failed': 'تعذّر نقلها.',
  'account_delete.blocked_shared_org': 'تملك مؤسسة فيها أعضاء آخرون: {names}. انقل الملكية إلى عضو آخر أو أزل الأعضاء الآخرين أولًا (الأعضاء)، ثم عد إلى هنا.',
  'account_delete.blocked_session': 'لا يمكن حذف حساب من هذه الجلسة. سجّل الدخول بصفتك صاحب الحساب لحذفه.',
  'account_delete.button': 'حذف حسابي…',
  'account_delete.dialog_title': 'هل تريد حذف حسابك؟',
  'account_delete.dialog_warning': 'يحذف هذا حسابك وكل ما هو مذكور أدناه نهائيًا. لا يمكن التراجع عنه.',
  'account_delete.confirm_label': 'اكتب بريدك الإلكتروني ({email}) للتأكيد',
  'account_delete.password_label': 'كلمة مرورك',
  'account_delete.code_label': 'رمز من تطبيق المصادقة (أو رمز استرداد)',
  'account_delete.reauth_recent': 'سجّلت الدخول قبل لحظات، فلا حاجة إلى كلمة مرور. أكمل خلال {minutes} من الدقائق من وقت الدخول.',
  'account_delete.reauth_needed': 'لأمانك، سجّل الدخول من جديد أولًا. تعود بعدها إلى هنا وأمامك {minutes} من الدقائق للإكمال.',
  'account_delete.reauth_button': 'تسجيل الدخول من جديد',
  'account_delete.deleting': 'جارٍ الحذف…',
  'account_delete.err_confirm': 'اكتب بريدك الإلكتروني كما هو ظاهر تمامًا.',
  'account_delete.err_password': 'أدخل كلمة مرورك.',

  // ---- ai ----
  'ai.job.cancelled': 'تم إلغاء الإنشاء.',
  'ai.job.queued': 'جارٍ البدء…',
  'ai.job.working': 'جارٍ العمل…',
  'ai.job.planning': 'جارٍ تخطيط التصميم…',
  'ai.job.filling': 'جارٍ كتابة المحتوى…',
  'ai.job.reviewing': 'جارٍ مراجعة التصميم…',
  'ai.job.fallback': 'جارٍ تجربة وصف أبسط…',
  'ai.job.images': 'جارٍ إنشاء الصور: {done} من {total}…',
  'ai.job.done': 'جارٍ الإنهاء…',

  // ---- ai_guide ----
  'ai_guide.title': 'أي ذكاء اصطناعي أستخدم؟',
  'ai_guide.lead': 'تعمل كل الخيارات أدناه مع ScreenTinker، وتختلف فيما تشغّله وطريقة تسعيرها ومكان ذهاب محتواك. اختر واحدًا لتعبئة عنوانه، ثم الصق مفتاحه.',
  'ai_guide.only_private': 'لا تسمح مؤسستك إلا بالذكاء الاصطناعي الخاص، لذا تظهر الخيارات التي تعمل على شبكتك فقط.',
  'ai_guide.rec.easiest': 'الأسهل: OpenAI',
  'ai_guide.rec.easiest_why': 'مفتاح واحد للشرائح والصور، وللترجمة المصاحبة حتى فبراير 2027.',
  'ai_guide.rec.onsite': 'داخل مقرك فقط: Ollama',
  'ai_guide.rec.onsite_why': 'تعمل النصوص على أجهزتك. أضف stable-diffusion.cpp للصور وSpeaches للترجمة المصاحبة. على خادم مستضاف يحتاج كل منها إلى مضيف سمح به القائم على الخادم.',
  'ai_guide.rec.microsoft': 'تستخدم Microsoft بالفعل: Azure OpenAI',
  'ai_guide.rec.microsoft_why': 'يعمل ضمن اشتراك Azure ومنطقتك، وفق اتفاقيتك مع Microsoft.',
  'ai_guide.rec.nokey': 'بلا مفتاح: رصيد الصور المستضاف',
  'ai_guide.rec.nokey_why': 'يمكن لهذا الخادم إنشاء الصور لك برصيد مدفوع مسبقًا. للصور فقط.',
  'ai_guide.feature.text': 'الشرائح والنصوص',
  'ai_guide.feature_tip.text': 'شرائح وتصاميم من جملة، ومجموعات لافتات للبداية، والترجمة (نموذج نصي).',
  'ai_guide.feature_tip.images': 'خلفيات بالذكاء الاصطناعي وتصاميم بطبقات (نموذج صور).',
  'ai_guide.feature_tip.speech': 'الترجمة المصاحبة للفيديو (نموذج تحويل الكلام إلى نص).',
  'ai_guide.cap.some': 'حسب الحالة',
  'ai_guide.setup.easy': 'إعداد سهل',
  'ai_guide.setup.medium': 'يحتاج إلى بعض الإعداد',
  'ai_guide.privacy': 'بياناتك',
  'ai_guide.get_key': 'الحصول على مفتاح',
  'ai_guide.cost.openai': 'الدفع حسب الاستخدام: النص لكل رمز نصي (token)، والصور لكل صورة، والترجمة المصاحبة لكل دقيقة. لا توجد فئة مجانية للـ API.',
  'ai_guide.cost.azure': 'الدفع حسب الاستخدام على فاتورة Azure، لكل رمز نصي (token) ولكل صورة.',
  'ai_guide.cost.gemini': 'فئة مجانية لبعض النماذج النصية (بحدود)، وتحتاج الصور إلى مفتاح مدفوع.',
  'ai_guide.cost.openrouter': 'رصيد مدفوع مسبقًا، لكل رمز نصي (token) بسعر كل نموذج.',
  'ai_guide.cost.xai': 'الدفع حسب الاستخدام: النص لكل رمز نصي (token)، والصور لكل صورة.',
  'ai_guide.cost.anthropic': 'الدفع حسب الاستخدام، لكل رمز نصي (token).',
  'ai_guide.cost.ollama': 'مجاني ومفتوح المصدر. الجهاز من عندك (بطاقة الرسوميات تفيد كثيرًا).',
  'ai_guide.cost.lmstudio': 'مجاني حتى للعمل. الجهاز من عندك.',
  'ai_guide.cost.other': 'حسب أسعار تلك الخدمة.',
  'ai_guide.cost.hosted': 'رصيد مدفوع مسبقًا يُشترى من هذا الخادم، لكل صورة.',
  'ai_guide.privacy.openai': 'سحابة OpenAI. لا يُستخدم محتوى API للتدريب افتراضيًا، ويُحتفظ به حتى 30 يومًا لفحص إساءة الاستخدام.',
  'ai_guide.privacy.azure': 'اشتراك Azure الخاص بك في المنطقة التي تختارها. لا يُشارَك مع OpenAI ولا يُستخدم للتدريب.',
  'ai_guide.privacy.gemini': 'سحابة Google. في الفئة المجانية قد تستخدم Google المحتوى لتحسين منتجاتها، ولا تفعل ذلك مع المفتاح المدفوع.',
  'ai_guide.privacy.openrouter': 'وسيط إلى مزوّدين كثيرين. لا يحتفظ OpenRouter بالأوصاف افتراضيًا، ولكل مزوّد سياسته.',
  'ai_guide.privacy.xai': 'سحابة xAI. راجع سياسة البيانات لدى xAI.',
  'ai_guide.privacy.anthropic': 'سحابة Anthropic. لا يُستخدم محتوى API للتدريب افتراضيًا.',
  'ai_guide.privacy.ollama': 'على أجهزتك. لا يخرج شيء من شبكتك.',
  'ai_guide.privacy.lmstudio': 'على جهازك. لا يخرج شيء من شبكتك.',
  'ai_guide.privacy.other': 'حسب الخدمة أو الخادم.',
  'ai_guide.privacy.hosted': 'تُرسل أوصاف الصور إلى مزوّد الصور لهذا الخادم.',
  'ai_guide.note.openai': 'الخيار الأبسط. تستخدم الترجمة المصاحبة whisper-1 الذي توقفه OpenAI في 26 فبراير 2027، ولم يتأكد بعد أن بديله المعلن gpt-transcribe ينشئ ترجمة مصاحبة هنا، لذا Speaches هو البديل المضمون. قد تتطلب نماذج الصور توثيق مؤسستك لدى OpenAI أولًا.',
  'ai_guide.note.azure': 'انشر نموذج محادثة (ونموذج صور أو whisper إن أردت) في Azure AI Foundry، ثم استخدم أسماء النشر كأسماء للنماذج.',
  'ai_guide.note.gemini': 'النصوص والصور عبر واجهة Google المتوافقة مع OpenAI. بلا ترجمة مصاحبة.',
  'ai_guide.note.openrouter': 'مفتاح واحد لمئات النماذج النصية من شركات كثيرة. لا صور ولا ترجمة مصاحبة عبر هذه الواجهة.',
  'ai_guide.note.xai': 'نماذج Grok النصية وصور Grok Imagine. بلا ترجمة مصاحبة.',
  'ai_guide.note.anthropic': 'يكتب Claude جيدًا. توفّر Anthropic واجهتها المتوافقة مع OpenAI للاختبار أساسًا، وبلا صور أو ترجمة مصاحبة.',
  'ai_guide.note.ollama': 'ثبّت Ollama ونزّل نموذجًا ثم وجّه ScreenTinker إليه. نموذج 8B بداية جيدة.',
  'ai_guide.note.lmstudio': 'تطبيق لسطح المكتب: نزّل نموذجًا وشغّل خادمه المحلي.',
  'ai_guide.note.other': 'أي خادم يدعم واجهة OpenAI: ‏vLLM أو LocalAI أو LiteLLM أو بوابة شركتك.',
  'ai_guide.hosted.name': 'رصيد الصور المستضاف',
  'ai_guide.local_companions': 'على أجهزتك، إلى جانب نموذج نصي محلي:',
  'ai_guide.companion.sdcpp': 'stable-diffusion.cpp (الصور)',
  'ai_guide.companion.comfyui': 'ComfyUI (الصور)',
  'ai_guide.companion.speaches': 'Speaches (الترجمة المصاحبة)',
  'ai_guide.local_hidden': 'لا يظهر Ollama وLM Studio: لا يصل هذا الخادم المستضاف إلى خادم على شبكتك إلا بعد أن يسمح به القائم على الخادم (محلي / خاص أعلاه).',
  'ai_guide.checked': 'آخر مراجعة {date}. يغيّر المزوّدون النماذج والأسعار كثيرًا، وتجد تفاصيل اليوم في الروابط.',
  'ai_guide.docs_link': 'المقارنة الكاملة وخطوات الإعداد',

  // ---- ai_hosted ----
  'ai_hosted.credits_one': 'رصيد واحد',
  'ai_hosted.credits_other': '{n} رصيد',
  'ai_hosted.credits_two': 'رصيدان',
  'ai_hosted.credits_few': '{n} أرصدة',
  'ai_hosted.credits_many': '{n} رصيدًا',
  'ai_hosted.needs': 'تحتاج هذه الصورة إلى رصيد {needed}، ولديك {balance}.',
  'ai_hosted.not_enough': 'رصيد الذكاء الاصطناعي غير كافٍ.',
  'ai_hosted.ask_admin': 'اطلب من مسؤول المؤسسة شراء المزيد.',
  'ai_hosted.no_checkout': 'الشراء عبر الإنترنت غير مضبوط هنا، فتواصل مع المسؤول.',
  'ai_hosted.buy_confirm': 'هل تريد شراء رصيد {credits} بسعر {price}؟ (الباقات الأكبر في الإعدادات ← رصيد الذكاء الاصطناعي.)',
  'ai_hosted.images_from': 'مصدر الصور',
  'ai_hosted.path_byo': 'خدمتي الخاصة',
  'ai_hosted.path_hosted': 'رصيد ScreenTinker',
  'ai_hosted.model_title': 'النموذج والدقة والجودة: يعرض كل سطر تكلفته',
  'ai_hosted.cheapest': '(الأرخص)',
  'ai_hosted.not_enough_short': '(الرصيد غير كافٍ)',
  'ai_hosted.credits_left': 'الرصيد المتبقي: {n}',
  'ai_hosted.included_month': '(منه {n} مشمول هذا الشهر)',
  'ai_hosted.buy': 'شراء رصيد',
  'ai_hosted.rate_stale': 'آخر تحقق من قائمة الأسعار {date}. راجع أسعار المزوّدين من جديد.',
  'ai_hosted.choose_model': 'اختر نموذجًا أولًا.',
  'ai_hosted.generate_confirm': "هل تريد الإنشاء بـ {row}؟\n\nيُخصم رصيد {credits} ({price})، ولديك {balance}. لا يُخصم شيء إذا فشل الإنشاء.",

  // ---- ai_settings ----
  'ai_settings.title': 'الذكاء الاصطناعي',
  'ai_settings.lead': 'اختر مزوّد الذكاء الاصطناعي والصق مفتاح API. تظهر النماذج المتاحة ويُختار لك نموذج مناسب للنصوص وآخر للصور، ثم يؤكد اختبار قصير أنه يعمل. يحاسبك المزوّد مباشرة، وتُحفظ المفاتيح مشفّرة ولا تظهر مرة أخرى.',
  'ai_settings.provider.openai': 'OpenAI',
  'ai_settings.provider.azure': 'Azure OpenAI',
  'ai_settings.provider.gemini': 'Google Gemini',
  'ai_settings.provider.openrouter': 'OpenRouter',
  'ai_settings.provider.xai': 'xAI (Grok)',
  'ai_settings.provider.anthropic': 'Anthropic (Claude، واجهة متوافقة مع OpenAI)',
  'ai_settings.provider.ollama': 'Ollama',
  'ai_settings.provider.lmstudio': 'LM Studio',
  'ai_settings.provider.other': 'خدمة أخرى متوافقة مع OpenAI',
  'ai_settings.azure_resource': 'اسم مورد Azure أو عنوانه',
  'ai_settings.azure_hint': 'مثل contoso أو https://contoso.openai.azure.com. أسماء النماذج أدناه هي أسماء النشر لديك.',
  'ai_settings.get_key': 'من أين أحصل على مفتاح؟',
  'ai_settings.local_use_private': 'الخادم على شبكتك يُضبط من "محلي / خاص" أعلاه، حيث يمكن السماح به لهذه المؤسسة.',
  'ai_settings.no_images_here': 'لا يوفّر هذا المزوّد واجهة لإنشاء الصور. فعّل خدمة صور منفصلة أدناه لإنشائها.',
  'ai_settings.text_model': 'نموذج النصوص',

  // ---- private_ai ----
  'private_ai.text_model': 'نموذج النصوص',

  // ---- ai_settings ----
  'ai_settings.models_found': 'النماذج المتاحة {n}، منها للنصوص {chat}.',
  'ai_settings.type_model': 'أو اكتب اسم نموذج',
  'ai_settings.choose_model': 'اختر نموذجًا (المتاح {n})',
  'ai_settings.group.chat': 'نماذج النصوص',
  'ai_settings.group.image': 'نماذج الصور',
  'ai_settings.group.speech': 'نماذج الكلام',
  'ai_settings.group.embedding': 'نماذج التضمين',
  'ai_settings.group.moderation': 'نماذج الإشراف على المحتوى',
  'ai_settings.group.other': 'نماذج أخرى',
  'ai_settings.auto_chat': 'تم اختيار {model}: أحدث نموذج نصي عام في هذه الخدمة. اختر غيره أعلاه إن أردت، ثم احفظ.',
  'ai_settings.auto_chat_replaced': '‏{was} نموذج {kind} وليس للنصوص، لذا اختير {model} بدلًا منه. احفظ لاعتماده.',
  'ai_settings.auto_image': 'تم اختيار {model} للصور: أحدث نموذج صور في هذه الخدمة.',
  'ai_settings.auto_image_on': 'تستطيع هذه الخدمة إنشاء الصور أيضًا، لذا فُعّلت الصور مع {model}. إذا لم تكن تريدها فاضبط مزوّد الصور على "متوقف" قبل الحفظ.',
  'ai_settings.auto_image_replaced': '‏{was} نموذج {kind} وليس للصور، لذا اختير {model} بدلًا منه. احفظ لاعتماده.',
  'ai_settings.offer_wrong_kind': '‏{was} نموذج {kind} ولا يناسب هذا الحقل. المقترح: {model}.',
  'ai_settings.use_model': 'استخدام {model}',
  'ai_settings.need_azure_resource': 'أدخل اسم مورد Azure أو عنوانه أولًا.',
  'ai_settings.suggested': 'المقترح: {model}.',
  'ai_settings.image_openai': 'OpenAI أو متوافق معها',
  'ai_settings.image_sdcpp': 'Stable Diffusion محلي (sd.cpp)',
  'ai_settings.separate_images': 'استخدام مفتاح أو خدمة مختلفة للصور',
  'ai_settings.image_key_ph': 'يلزم فقط إذا كانت خدمة الصور تستخدم مفتاحًا آخر',
  'ai_settings.load_image_models': 'تحميل نماذج الصور',
  'ai_settings.image_models_found': 'نماذج الصور المتاحة: {n}.',
  'ai_settings.hosted_note': 'يوفّر هذا الخادم أيضًا رصيد صور مستضافًا لا يحتاج إلى مفتاح.',
  'ai_settings.hosted_link': 'عرض رصيد الذكاء الاصطناعي',
  'ai_settings.stt_same': 'استخدام خدمة النصوص ومفتاحها',
  'ai_settings.need_model': 'أدخل عنوان الخدمة واختر نموذجًا للنصوص أولًا.',
  'ai_settings.working': 'يعمل: أجاب {model} خلال {ms} مللي ثانية.',
  'ai_settings.test_failed': 'لا يعمل بعد. قال المزوّد: {error}',
  'ai_settings.saved_with_warnings': 'تم حفظ إعدادات الذكاء الاصطناعي. راجع الملاحظات أدناه.',
  'ai_settings.set_up_in_settings': 'ضبط الذكاء الاصطناعي من الإعدادات',
  'ai_settings.layout_title': 'تصميم اللافتات',
  'ai_settings.layout_review': 'مراجعة التصاميم بجولة ثانية من الذكاء الاصطناعي',
  'ai_settings.layout_review_hint': 'تُخطَّط اللافتات المُنشأة منطقة بمنطقة وتُرتَّب وتُفحص تلقائيًا (النص الذي لا يتسع أو يتداخل أو يصعب قراءته لصغره أو ضعف تباينه). عند التفعيل يراجع نموذج النصوص أيضًا كل تصميم مكتمل مرة واحدة، وقد يختصر الكلمات أو يغيّر الأحجام والألوان. يعني ذلك طلبًا إضافيًا إلى خدمتك لكل لافتة. متوقف افتراضيًا.',
  'ai_settings.speed': 'سرعة نموذج الذكاء الاصطناعي',
  'ai_settings.speed_default': 'افتراضي الخادم ({scale}x)',
  'ai_settings.speed_normal': 'عادية (1x)',
  'ai_settings.speed_slow': 'بطيئة، مثل نموذج محلي على المعالج (2x)',
  'ai_settings.speed_very_slow': 'بطيئة جدًا (4x)',
  'ai_settings.speed_hint_self': 'المدة المسموح بها لطلبات الذكاء الاصطناعي قبل إيقافها: إنشاء اللافتات والصور والاختبار وتحميل النماذج (تحتفظ الترجمة المصاحبة بحد 10 دقائق). اختر "بطيئة" أو "بطيئة جدًا" لنموذج يحتاج إلى دقائق لكل إجابة. يعمل إنشاء اللافتات في المصمم ومحرر الشرائح في الخلفية، فلا يقطعه الوكيل العكسي أمام هذا الخادم. أما الطلبات الأخرى فزِد لها مهلة القراءة في الوكيل أيضًا.',
  'ai_settings.speed_hint_hosted': 'المدة المسموح بها لطلبات الذكاء الاصطناعي قبل إيقافها: إنشاء اللافتات والصور والاختبار وتحميل النماذج (تحتفظ الترجمة المصاحبة بحد 10 دقائق). يعمل إنشاء اللافتات في المصمم ومحرر الشرائح في الخلفية، فلا يقطعه حد 100 ثانية الذي تضعه هذه الخدمة على الطلب الواحد. ما زال الحد يسري على الطلبات الأخرى.',
  'ai_settings.kind.chat': 'نصوص',
  'ai_settings.kind.speech': 'كلام',
  'ai_settings.kind.embedding': 'تضمين',
  'ai_settings.kind.moderation': 'إشراف',
  'ai_settings.kind.other': 'من نوع آخر',
  'ai_settings.warn.not_api_site': '‏{host} هو موقع المحادثة وليس واجهة API. استخدم {suggest} كعنوان للخدمة.',
  'ai_settings.warn.not_api_site_none': '‏{host} موقع محادثة بلا واجهة API يمكن استخدامها. اختر مزوّدًا من القائمة.',
  'ai_settings.warn.missing_api_path': 'يبدو أن عنوان الخدمة ينقصه مسار API. جرّب {suggest}.',
  'ai_settings.warn.endpoint_suffix': 'أدخل العنوان الأساسي فقط دون مسار الطلب. جرّب {suggest}.',
  'ai_settings.warn.azure_shape': 'لـ Azure OpenAI استخدم عنوان v1: ‏{suggest}، وضع اسم النشر في حقل النموذج.',
  'ai_settings.warn.url_credentials': 'يحتوي عنوان الخدمة المحفوظ على اسم مستخدم أو كلمة مرور. أزلهما وضع المفتاح في حقل مفتاح API.',
  'ai_settings.warn.key_cleared': 'انتقل عنوان الخدمة إلى خادم آخر، فلم يُحتفظ بالمفتاح المحفوظ. الصق مفتاح الخادم الجديد.',
  'ai_settings.warn.image_key_missing': 'كانت الصور تستخدم مفتاح النصوص على الخادم القديم وأصبحت بلا مفتاح. الصق مفتاحًا لخدمة الصور، أو انقلها إلى خادم النصوص نفسه.',
  'ai_settings.warn.stt_key_missing': 'كان تحويل الكلام إلى نص يستخدم مفتاح النصوص على الخادم القديم وأصبح بلا مفتاح. الصق مفتاحًا له، أو حدد "استخدام خدمة النصوص ومفتاحها".',
  'ai_settings.warn.models_unlisted': 'تعذّر فحص قائمة النماذج: {error}',
  'ai_settings.warn.text_model_wrong_kind': 'يبدو أن {model} نموذج {kind} وليس للنصوص.',
  'ai_settings.warn.text_model_wrong_kind_suggest': 'يبدو أن {model} نموذج {kind} وليس للنصوص. جرّب {suggest}.',
  'ai_settings.warn.image_model_wrong_kind': 'يبدو أن {model} نموذج {kind} وليس للصور.',
  'ai_settings.warn.image_model_wrong_kind_suggest': 'يبدو أن {model} نموذج {kind} وليس للصور. جرّب {suggest}.',
  'ai_settings.warn.model_not_listed': 'النموذج {model} ليس في قائمة الخدمة. تحقق من كتابته.',
  'ai_settings.warn.model_not_listed_suggest': 'النموذج {model} ليس في قائمة الخدمة. هل تقصد {suggest}؟',
  'ai_settings.warn.model_empty': 'لم يُختر نموذج للنصوص. {suggest} متاح.',
  'ai_settings.warn.image_model_empty': 'الصور مفعّلة لكن لم يُختر نموذج لها. {suggest} متاح.',
  'ai_settings.warn.image_model_none_listed': 'الصور مفعّلة، لكن لا توجد نماذج صور في هذه الخدمة. اختر نموذج صور أو خدمة صور منفصلة.',
  'ai_settings.warn.image_endpoint_missing': 'الصور مفعّلة لكن لا يوجد عنوان لخدمة الصور.',

  // ---- ai_setup ----
  'ai_setup.title': 'تجهيز شاشاتي بالذكاء الاصطناعي',
  'ai_setup.task': 'تجهيز شاشاتي بالذكاء الاصطناعي',
  'ai_setup.short': 'التجهيز بالذكاء الاصطناعي',
  'ai_setup.task_desc': 'صف مكانك في جملة واحدة واحصل على مجموعة لافتات للبداية',
  'ai_setup.task_desc_private': 'مجموعة لافتات للبداية يكتبها الذكاء الاصطناعي على شبكتك',
  'ai_setup.lead': 'حدثنا عن مكانك في جملة واحدة. يقترح الذكاء الاصطناعي بضع لافتات، وتراجع كلًا منها قبل أن يظهر شيء على أي شاشة.',
  'ai_setup.describe_label': 'مكانك في جملة واحدة',
  'ai_setup.describe_ph': 'مخبز صغير في عمّان، مفتوح من 7 ص إلى 5 م، نبيع الخبز والمعجنات',
  'ai_setup.suggest': 'اقتراح لافتات',
  'ai_setup.need_description': 'اكتب جملة عن مكانك أولًا.',
  'ai_setup.thinking': 'جارٍ التفكير… قد يستغرق ذلك دقيقة.',
  'ai_setup.slow_local': 'قد يستغرق الذكاء الاصطناعي على جهازك دقيقة أو دقيقتين للإجابة.',
  'ai_setup.privacy_cloud': 'يُرسل ما تكتبه هنا إلى مزوّد الذكاء الاصطناعي المضبوط لمساحة العمل هذه.',
  'ai_setup.failed': 'تعذّر على الذكاء الاصطناعي اقتراح لافتات. حاول من جديد.',
  'ai_setup.pick_title': 'اختر اللافتات التي تريدها',
  'ai_setup.pick_lead_one': 'اقترح الذكاء الاصطناعي لافتة واحدة.',
  'ai_setup.pick_lead_other': 'اقترح الذكاء الاصطناعي {n} لافتة.',
  'ai_setup.pick_lead_two': 'اقترح الذكاء الاصطناعي لافتتين.',
  'ai_setup.pick_lead_few': 'اقترح الذكاء الاصطناعي {n} لافتات.',
  'ai_setup.pick_hint': 'في الخطوة التالية يمكنك تغيير كل كلمة في كل لافتة قبل اختيار الشاشات.',
  'ai_setup.pick_one': 'حدد لافتة واحدة على الأقل.',
  'ai_setup.check_each': 'راجع كل لافتة',
  'ai_setup.sign_of': 'اللافتة {n} من {total}',
  'ai_setup.next_sign': 'اللافتة التالية',
  'ai_setup.skip': 'استبعاد هذه',
  'ai_setup.include': 'تضمين هذه من جديد',
  'ai_setup.all_skipped': 'استُبعدت كل اللافتات. ارجع وضمّن واحدة على الأقل.',
  'ai_setup.made_one': 'تم إنشاء لافتة واحدة.',
  'ai_setup.made_other': 'تم إنشاء {n} لافتة.',
  'ai_setup.made_two': 'تم إنشاء لافتتين.',
  'ai_setup.made_few': 'تم إنشاء {n} لافتات.',
  'ai_setup.saved_title': 'تم حفظ اللافتات',
  'ai_setup.publish_note_one': 'التجهيز بالذكاء الاصطناعي: لافتة واحدة',
  'ai_setup.publish_note_other': 'التجهيز بالذكاء الاصطناعي: {n} لافتة',
  'ai_setup.publish_note_two': 'التجهيز بالذكاء الاصطناعي: لافتتان',
  'ai_setup.publish_note_few': 'التجهيز بالذكاء الاصطناعي: {n} لافتات',

  // ---- api ----
  'api.err.area_read_only': 'هذا القسم للعرض فقط بالنسبة إليك.',
  'api.err.scope_restricted': 'هذا خارج ما هو متاح لك في مساحة العمل هذه.',
  'api.err.scope_screen_wall': 'هذه الشاشة جزء من جدار فيديو، لذا تعرض قائمة تشغيل الجدار.',
  'api.err.scope_screen_mandated': 'المكتب الرئيسي يحدد ما تعرضه هذه الشاشة.',
  'api.err.scope_deck_playlist': 'تحتوي قائمة تشغيل هذا العرض على تغييرات لم تُنشر بعد، وهي خارج ما هو متاح لك. اطلب من مشرف مساحة العمل نشرها.',
  'api.err.scope_folder_required': 'اختر أحد المجلدات المتاحة لك، فلا يمكنك إضافة محتوى خارجها.',
  'api.err.scope_smart_playlist': 'توجد قائمة ذكية أعدّها مسؤول خارج المجلدات والقوائم المتاحة لك، وقد يضيف هذا التغيير شيئًا إليها أو يزيله منها. اطلب من مسؤول مساحة العمل إجراءه.',
  'api.err.scope_content_in_use': 'تستخدم هذا قائمةُ تشغيل خارج المجلدات والقوائم المتاحة لك. اطلب من مسؤول مساحة العمل حذفه.',
  'api.err.scope_folder_not_empty': 'هذا المجلد ليس فارغًا. انقل ما فيه (وفي مجلداته الفرعية) أو احذفه أولًا.',
  'api.err.pair_rate_limited': 'محاولات إقران كثيرة. انتظر {seconds} ث ثم حاول من جديد.',
  'api.err.request_failed': 'فشل الطلب',
  'api.err.mesh_read_only': 'تعرض هذا الخادم للقراءة فقط. عد إلى خادمك لإجراء تغييرات.',
  'api.err.mesh_unavailable': 'هذا غير متاح أثناء عرض خادم مرتبط. عد إلى خادمك.',
  'api.err.mesh_write_refused': 'لم يقبل ذلك الخادم التغيير.',
  'api.err.mesh_no_answer': 'لم يستجب ذلك الخادم',
  'api.err.session_expired': 'انتهت الجلسة',
  'api.err.upload_failed_status': 'فشل الرفع ({status})',
  'api.err.upload_unreadable': 'نجح الرفع لكن تعذّرت قراءة الرد',
  'api.err.upload_partial_one': '{error} (تم رفع {done} من ملف واحد قبل الفشل)',
  'api.err.upload_partial_other': '{error} (تم رفع {done} من {n} ملف قبل الفشل)',
  'api.err.upload_partial_two': '{error} (تم رفع {done} من ملفين قبل الفشل)',
  'api.err.upload_partial_few': '{error} (تم رفع {done} من {n} ملفات قبل الفشل)',
  'api.err.upload_partial_many': '{error} (تم رفع {done} من {n} ملفًا قبل الفشل)',
  'api.err.upload_ws_fallback': 'مساحة العمل التي بدأت فيها',
  'api.err.upload_workspace_changed': 'تغيّرت مساحة العمل في علامة تبويب أخرى، فلم يُرفع هذا. عد إلى {workspace} وارفعه من جديد.',
  'api.err.upload_workspace_changed_partial': 'توقف الرفع بعد {done} من {n} من الملفات: تغيّرت مساحة العمل في علامة تبويب أخرى. ما رُفع ({done}) موجود في {workspace}، ولم يُرفع الباقي.',
  'api.err.image_unavailable': 'الصورة غير متاحة',
  'api.err.preview_unavailable': 'المعاينة غير متاحة',
  'api.err.revision_media_gone': 'لم تعد وسائط هذا الإصدار محفوظة',

  // ---- audience ----
  'audience.subtitle': 'كم شخصًا نظر إلى شاشاتك ولأي مدة. متوقف ما لم تفعّله.',
  'audience.privacy_heading': 'كيف يعمل، وما لا يفعله أبدًا',
  'audience.privacy_1': 'تعثر كاميرا الشاشة نفسها وكاشف مدمج في المشغّل على الوجوه التي تنظر إلى الشاشة. يحدث كل ذلك على الشاشة.',
  'audience.privacy_2': 'لا تُحفظ أي صورة أو فيديو أو وجه أو ما قد يحدد هوية شخص، ولا يخرج ذلك من الشاشة أبدًا. تُحذف كل لقطة فور العد.',
  'audience.privacy_3': 'تُرسل أرقام فقط: لكل دقيقة، كم شخصًا كان في المجال، وكم نظر، ولأي مدة. لا يُتعرف على أحد، ولا يُتتبع بين الدقائق، ولا يُقدَّر عمره أو جنسه.',
  'audience.privacy_4': 'يرفض الخادم كل ما ليس من هذه الأرقام، فلا يستطيع المشغّل إرسال أكثر منها حتى لو حاول.',
  'audience.privacy_notice_hint': 'أخبر الناس أين تعدّهم. تجد إشعارًا جاهزًا للطباعة في docs/audience-counting.md. راجع القوانين في أماكن شاشاتك (GDPR وBIPA وCCPA وغيرها) قبل التفعيل.',
  'audience.org_heading': 'إعدادات المؤسسة',
  'audience.org_admin_only': 'لا يغيّر هذه الإعدادات إلا مالك المؤسسة أو مسؤولها.',
  'audience.allow': 'السماح بعدّ الجمهور في هذه المؤسسة',
  'audience.indicator': 'إظهار أيقونة كاميرا صغيرة على الشاشات التي تعدّ',
  'audience.fps': 'اللقطات المفحوصة في الثانية',
  'audience.min_dwell': 'ثواني النظر التي تُحتسب مشاهدة',
  'audience.retention': 'الاحتفاظ بالأعداد لمدة (بالأيام)',
  'audience.saved': 'تم حفظ إعدادات الجمهور',
  'audience.confirm_allow': 'هل تريد السماح بعدّ الجمهور بالكاميرا لهذه المؤسسة؟ لا تبدأ أي شاشة العد حتى تفعّله أدناه.',
  'audience.screens_heading': 'الشاشات التي تعدّ',
  'audience.screens_hint': 'فعّل شاشات مفردة، أو مجموعة لتشمل كل شاشاتها. تطلب الشاشة إذن الكاميرا في المرة الأولى.',
  'audience.screens_hint_off': 'اسمح بعدّ الجمهور للمؤسسة أعلاه أولًا.',
  'audience.count_here': 'العد',
  'audience.state_counting': 'تعدّ الآن',
  'audience.state_no_camera': 'لم يُبلغ هذا المشغّل عن كاميرا يمكنه العد بها. يحتاج مشغّل Raspberry Pi أو Windows أيضًا إلى إضافة عدّ الجمهور (تُختار عند التثبيت) وكاميرا USB',
  'audience.no_screens': 'لا توجد شاشات في مساحة العمل هذه بعد.',
  'audience.enabled_toast': 'تم تفعيل العد',
  'audience.disabled_toast': 'تم إيقاف العد',
  'audience.report_heading': 'التقرير',

  // ---- bi ----
  'bi.w_report': 'التقرير',

  // ---- audience ----
  'audience.no_data': 'لا توجد أعداد للجمهور في هذه الفترة.',
  'audience.impressions': 'المشاهدات',
  'audience.arrivals': 'من مرّوا',
  'audience.avg_dwell': 'متوسط مدة النظر',
  'audience.peak': 'أكبر عدد في وقت واحد',
  'audience.by_hour': 'المشاهدات حسب ساعة اليوم',
  'audience.dwell_heading': 'مدة نظر الناس',
  'audience.by_day': 'المشاهدات في اليوم',
  'audience.by_item': 'حسب المحتوى على الشاشة',
  'audience.by_playlist': 'حسب قائمة التشغيل',
  'audience.per_play': 'المشاهدات لكل عرض',
  'audience.unattributed': 'بين العناصر',
  'audience.deleted_item': 'عنصر محذوف',

  // ---- bi ----
  'bi.blurb': 'اربط Grafana أو Power BI أو Tableau ليتمكن المحررون من عرض لوحات البيانات على الشاشات. تبقى الرموز والأسرار على هذا الخادم، ولا تحصل الشاشات إلا على صورة أو رمز قصير الأجل للعرض فقط.',
  'bi.none': 'لا توجد اتصالات بعد.',
  'bi.f_kind': 'الخدمة',
  'bi.kind_grafana': 'Grafana',
  'bi.kind_powerbi': 'Power BI',
  'bi.kind_tableau': 'Tableau',
  'bi.f_grafana_url': 'عنوان Grafana',
  'bi.f_grafana_token': 'رمز حساب الخدمة',
  'bi.hint_grafana': 'أنشئ حساب خدمة بدور Viewer وأضف رمزًا. تُحوَّل اللوحات إلى صور عبر Grafana Image Renderer الذي يجب تثبيته في Grafana.',
  'bi.hint_powerbi': 'سجّل تطبيقًا في Entra ID مع سر عميل، واسمح لكيانات الخدمة باستخدام واجهات Power BI من بوابة إدارة Power BI، وأضف التطبيق إلى كل مساحة عمل في Power BI تريد عرض تقاريرها (يكفي دور Viewer).',
  'bi.f_tableau_url': 'عنوان Tableau Cloud أو Server',
  'bi.f_tableau_site': 'الموقع Site (المعرّف في الرابط، والفارغ للموقع الافتراضي)',
  'bi.f_ca_client_id': 'معرّف العميل للتطبيق المتصل',
  'bi.f_ca_secret_id': 'معرّف السر',
  'bi.f_ca_secret_value': 'قيمة السر',
  'bi.f_tableau_user': 'مستخدم Tableau الذي تعرض الشاشات باسمه',
  'bi.hint_tableau': 'أنشئ تطبيقًا متصلًا (ثقة مباشرة) مع سر، واختر مستخدمًا مخصصًا لا يرى إلا اللوحات المعدّة للشاشات.',
  'bi.f_allow_private': 'السماح بعنوان شبكة خاصة (Grafana أو Tableau Server على شبكتك المحلية)',
  'bi.private_on': 'الشبكة الخاصة مسموح بها',
  'bi.secret_kept': 'اتركه فارغًا للإبقاء على السر المحفوظ',
  'bi.saved': 'تم حفظ الاتصال',
  'bi.removed': 'تمت إزالة الاتصال',
  'bi.confirm_delete_in_use': 'هل تريد إزالته على أي حال؟',
  'bi.check_renderer': 'مولّد الصور',
  'bi.check_sign_in': 'تسجيل الدخول',
  'bi.check_connection': 'الاتصال',
  'bi.w_connection': 'الاتصال',
  'bi.w_provider': 'خدمة لوحات البيانات',
  'bi.w_source': 'العرض عبر',
  'bi.w_source_connection': 'أحد اتصالاتنا',
  'bi.w_source_public': 'رابط عام (بلا تسجيل دخول)',
  'bi.w_public_url': 'الرابط العام',
  'bi.w_public_hint': 'لوحة Grafana عامة، أو رابط "Publish to web" من Power BI، أو عرض من Tableau Public. يستطيع كل من لديه الرابط رؤيته.',
  'bi.w_no_connection': 'لا يوجد لمؤسستك اتصال بهذه الخدمة بعد. يمكن لمسؤول المؤسسة إضافته من الإعدادات ← لوحات البيانات.',
  'bi.w_dashboard': 'معرّف اللوحة (UID)',
  'bi.w_uid_ph': 'الجزء الذي بعد ‎/d/ في عنوانها',
  'bi.w_nothing_found': 'لم يُعثر على شيء',
  'bi.w_panel': 'معرّف لوحة فرعية واحدة (اختياري)',
  'bi.w_vars': 'متغيرات القالب (اختياري)',
  'bi.w_group_id': 'معرّف مساحة العمل',
  'bi.w_report_id': 'معرّف التقرير',
  'bi.w_pages': 'الصفحات المعروضة (اختياري)',
  'bi.w_rotate_pages': 'التنقل بين كل الصفحات الظاهرة',
  'bi.w_view': 'العرض (Workbook/Sheet، أو الصق عنوانه)',
  'bi.w_rotate_sheets': 'التنقل بين أوراق المصنف',
  'bi.w_refresh': 'التحديث كل (بالثواني)',
  'bi.w_rotate': 'الصفحة التالية كل (بالثواني)',
  'bi.w_refresh_hint': 'تتحدّث صور Grafana كل 30 ثانية على الأقل (الافتراضي 5 دقائق). في Power BI وTableau تترك القيمة 0 التحديث للتقرير نفسه.',
  'bi.fit_contain': 'احتواء داخل الشاشة',
  'bi.fit_cover': 'ملء الشاشة (مع القص)',

  // ---- billing ----
  'billing.sale_tag': 'خصم {pct}%',
  'billing.sale_ends': 'ينتهي {when}',
  'billing.yearly_sale': 'سنويًا: <s class="billing-was">${was}</s> <b>${now}</b>/سنة',
  'billing.sale_dur_once': 'يسري سعر العرض على أول دفعة.',
  'billing.sale_dur_repeating': 'يسري سعر العرض على أول {n} من الأشهر.',
  'billing.sale_dur_forever': 'يسري سعر العرض طوال مدة اشتراكك.',
  'billing.title': 'الاشتراك',
  'billing.subtitle': 'إدارة خطتك والفوترة',
  'billing.recommended': 'موصى بها',
  'billing.recommended_why': 'تناسب شاشاتك ({n}) مع مجال للنمو',
  'billing.recommended_why_new': 'الخيار الأكثر شيوعًا للبداية',
  'billing.keep.title': 'عند انتهاء التجربة تحتفظ بـ',
  'billing.keep.content': 'كل محتواك وقوائم تشغيلك وجداولك',
  'billing.keep.screens': 'أول {n} من شاشاتك، وتستمر في العرض',
  'billing.keep.account': 'حسابك وفريقك كما هما تمامًا',
  'billing.lose.title': 'يتوقف مؤقتًا حتى تختار خطة',
  'billing.lose.screens': 'الشاشات بعد أول {n}',
  'billing.lose.remote_url': 'وسائط من رابط (روابط خارجية)',
  'billing.lose.remote_control': 'التحكم بشاشاتك عن بُعد',
  'billing.lose.storage': 'ملفات جديدة تتجاوز {size}',
  'billing.toast.payment_cancelled': 'أُغلقت صفحة الدفع دون خصم أي مبلغ. لم تتغير تجربتك ولا شاشاتك.',
  'billing.current_plan': 'الخطة الحالية',
  'billing.self_hosted': 'استضافة ذاتية',
  'billing.trial_days_left': 'تجربة، الأيام المتبقية: {n}',
  'billing.trial_ends': 'تنتهي تجربة {plan} بعد {n} من الأيام',
  'billing.trial_after': 'عند انتهاء التجربة تنتقل إلى الخطة المجانية (الشاشات: {n}). لا يُحذف شيء، ويمكنك اختيار خطة في أي وقت للاحتفاظ بكل الشاشات والميزات.',
  'billing.trial_ended': 'انتهت تجربة {plan} في {date}',
  'billing.trial_ended_after': 'أنت على الخطة المجانية (الشاشات: {n}). تعرض الشاشات الزائدة بطاقة توقف مؤقت حتى تختار خطة. لم يُحذف شيء.',
  'billing.storage_lc': 'مساحة تخزين',
  'billing.feat.remote_urls': 'روابط خارجية',
  'billing.feat.priority_support': 'أولوية في الدعم',
  'billing.available_plans': 'الخطط المتاحة',
  'billing.current': 'الحالية',
  'billing.per_month': '/شهر',
  'billing.yearly_save': 'أو ${price}/سنة (وفّر {pct}%)',
  'billing.manage_subscription': 'إدارة الاشتراك',
  'billing.org.belongs': 'تتبع هذه الخطة {org}. يغطي الاشتراك الواحد كل مساحات العمل والشاشات فيها.',
  'billing.org.ask_owner': 'لتغييرها أو إلغائها، اطلب ذلك من {owner} أو من مسؤول آخر في المؤسسة.',
  'billing.org.anyone_can_buy': 'يمكن لأي شخص في المؤسسة شراء خطة لها.',
  'billing.pay_refused.owner_only': 'تأتي خطة هذه المؤسسة من {owner}. الخطة التي تشتريها هنا تغطي حسابك وحده، لا شاشات هذه المؤسسة. اطلب من {owner} الترقية.',
  'billing.pay_refused.own_other_org': 'تأتي خطة هذه المؤسسة من {owner}، فلن تغطي الخطة التي تشتريها هنا شاشاتها. لشراء خطة للمؤسسة التي تملكها، انتقل إلى إحدى مساحات عملها أولًا.',
  'billing.pay_refused.cannot_add_screens': 'تتبع الخطط من يضيف الشاشات، ودورك هنا لا يسمح بإضافتها، فلن تغطي خطة على حسابك أيًا منها. اطلب من {owner} أو ممن يضيف الشاشات الترقية.',
  'billing.pay_refused.its_owner': 'مالكها',
  'billing.choose_org.label': 'لأي مؤسسة هذه الخطة؟',
  'billing.choose_org.label_or_change': 'هل تريد تغيير خطة هذه المؤسسة أم شراء خطة لمؤسسة أخرى؟',
  'billing.choose_org.change_current': '{org}: تغيير خطتها (يفتح إدارة الاشتراك)',
  'billing.choose_org.buy_for_other': 'أو شراء خطة جديدة لمؤسسة أخرى:',
  'billing.choose_org.required': 'اختر المؤسسة التي تخصها هذه الخطة أولًا.',
  'billing.choose_org.with_plan': 'لديها خطة بالفعل: {orgs}. يغيّرها مالكها أو مسؤول المؤسسة من "إدارة الاشتراك" في إحدى مساحات عملها.',
  'billing.covers.person': 'هذه الخطة لك، وتغطي الشاشات التي تضيفها في أي مؤسسة.',
  'billing.covers.owned_orgs': 'هذه الخطة لك، وتغطي كل مؤسسة تملكها.',
  'billing.self_hosted_note': 'وضع الاستضافة الذاتية: يمكن للمسؤولين تعيين الخطط دون فوترة.',
  'billing.toast.checkout_failed': 'تعذّر بدء الدفع: {error}',
  'billing.toast.portal_failed': 'تعذّر فتح بوابة الفوترة: {error}',
  'billing.banner.past_due': 'لم تنجح إحدى الدفعات. لم تتأثر شاشاتك حتى الآن، حدّث بطاقتك للاحتفاظ بخطتك.',
  'billing.banner.lapsed': 'انتقلت خطتك إلى المجانية لأن إحدى الدفعات لم تنجح. لم يُحذف شيء.',
  'billing.banner.update_card': 'تحديث البطاقة',
  'billing.toast.payment_success': 'تم الدفع بنجاح! تمت ترقية خطتك.',

  // ---- browser_key ----
  'browser_key.waiting': 'أرسلنا رسالة إلى {email}. وافق منها على هذا المتصفح ليصل ما تضيفه من محتوى جديد إلى شاشاتك. الرمز: {code}',
  'browser_key.again': 'إرسال الرسالة من جديد',
  'browser_key.refused': 'رُفض هذا المتصفح، فلن يصل المحتوى الجديد الذي تضيفه هنا إلى شاشاتك. إذا كان ذلك خطأ فراجع المسؤول.',
  'browser_key.joining': 'يجب أن يسمح لك شخص في مؤسستك بالنشر أولًا. أرسلنا إليهم رسالة.',
  'browser_key.nokey': 'لا يمكن الموافقة على هذا المتصفح هنا لأن الصفحة غير مفتوحة عبر https. لن يصل المحتوى الجديد الذي تضيفه إلى شاشاتك.',
  'browser_key.extra': 'محتوى جديد ضمن ما حفظته للتو لم تضفه أنت ({n}): {names}. لا يصل إلى شاشاتك إلا إذا سمحت به.',
  'browser_key.allow': 'سماح',
  'browser_key.failed': 'تعذّر تسجيل هذا المتصفح ({error}). لن يصل المحتوى الجديد الذي تضيفه هنا إلى شاشاتك. أبلغ المسؤول.',

  // ---- cloud_app ----
  'cloud_app.not_set_up': 'لم يُضبط',
  'cloud_app.working': 'يعمل، آخر اختبار {when}',
  'cloud_app.test_failed': 'فشل الاختبار: {error}',
  'cloud_app.saved_untested': 'محفوظ، ولم يُختبر بعد',
  'cloud_app.see_docs': 'راجع docs/cloud-documents.md.',

  // ---- email_change ----
  'email_change.dialog_title': 'تغيير بريدك الإلكتروني',
  'email_change.intro': 'تسجّل الدخول بـ {email}. سنرسل رابطًا إلى العنوان الجديد، ولا يتغير بريدك إلا عند فتحه. يصل إشعار إلى عنوانك الحالي أيضًا.',
  'email_change.new_label': 'البريد الإلكتروني الجديد',
  'email_change.submit': 'إرسال رابط التأكيد',
  'email_change.reauth_recent': 'سجّلت الدخول حديثًا، فلا حاجة إلى كلمة مرور. أرسل الرابط خلال {minutes} من الدقائق من وقت الدخول.',
  'email_change.reauth_needed': 'لأمانك، سجّل الخروج ثم ادخل من جديد، وغيّر بريدك خلال {minutes} من الدقائق.',
  'email_change.no_mail': 'لا يستطيع هذا الخادم إرسال البريد، فلا يمكن تأكيد عنوان جديد. اطلب من مسؤول الخادم ضبط البريد.',
  'email_change.err_email': 'أدخل بريدًا إلكترونيًا صالحًا.',
  'email_change.sent': 'ستجد في {email} رابطًا لتأكيد التغيير.',
  'email_change.pending': 'بانتظار تأكيد {email}.',
  'email_change.cancel': 'إلغاء التغيير',
  'email_change.cancelled': 'تم إلغاء تغيير البريد.',
  'email_change.sso_note': 'يأتي بريدك من مزوّد تسجيل الدخول الموحّد. غيّره من هناك.',
  'email_change.toast_done': 'تم تغيير بريدك الإلكتروني. سجّل الدخول بالعنوان الجديد من الآن فصاعدًا.',
  'email_change.toast_taken': 'أصبح ذلك العنوان مستخدمًا في حساب آخر، فأُلغي التغيير.',
  'email_change.toast_invalid': 'رابط تغيير البريد غير صالح أو منتهي الصلاحية.',

  // ---- exp ----
  'exp.row_badge': 'ضمن تجربة',
  'exp.row_badge_tip': 'توجد تجربة تعرض نسخًا مختلفة هنا. افتح "التجارب" لرؤيتها.',
  'exp.intro': 'جرّب من نسختين إلى أربع مما تعرضه الشاشة، واعرف أيها يبيع أكثر.',
  'exp.new': 'تجربة جديدة',
  'exp.empty': 'لا توجد تجارب بعد. اختر عنصرًا في قائمة تشغيل ونسخة أخرى لتجربتها، واعرف أيهما أفضل.',
  'exp.in_playlist': 'في {name}',
  'exp.ended_at': 'انتهت {when}',
  'exp.ends_at': 'تنتهي {when}',
  'exp.status.draft': 'مسودة',
  'exp.status.running': 'جارية',
  'exp.status.stopped': 'متوقفة',

  // ---- migrate ----
  'migrate.status.stopped': 'متوقفة',

  // ---- exp ----
  'exp.status.rolled_out': 'معمَّمة',
  'exp.mode.location': 'حسب الموقع',
  'exp.mode.location_hint': 'يعرض كل فرع نسخة واحدة طوال التجربة. الأنسب عندما تُحسب المبيعات لكل فرع.',
  'exp.mode.time': 'حسب وقت اليوم',
  'exp.mode.time_hint': 'تتناوب النسخ على الشاشات نفسها، وتتبدّل كل بضع ساعات وتدور على أيام الأسبوع. الأنسب لموقع واحد.',
  'exp.kind.content': 'صورة أو فيديو',
  'exp.kind.deck': 'لافتة أو شرائح',
  'exp.metric.units': 'الوحدات المبيعة',
  'exp.metric.revenue': 'إيرادات المبيعات',
  'exp.metric.orders': 'الطلبات',
  'exp.metric.scans': 'مسحات رمز QR',
  'exp.metric.impressions': 'من نظروا (الجمهور)',
  'exp.metric.dwell': 'مدة نظر الناس (الجمهور)',
  'exp.metric.value': 'أرقامك الخاصة (رفع CSV)',
  'exp.how_title': 'كيف تُحسب النتيجة',
  'exp.how_1': 'ما عرضته كل شاشة فعلًا مأخوذ من إثبات العرض، فلا تُحسب الشاشة المطفأة كأنها عرضت شيئًا. تُحسب الساعة لنسخة فقط إذا كانت وحدها على الشاشة.',
  'exp.how_2': 'حسب الموقع: يُقارن كل فرع بمبيعاته المعتادة قبل التجربة، فلا يفوز فرع كبير لمجرد حجمه. حسب وقت اليوم: تتناوب النسخ وتدور خلال الأسبوع، فلا تستأثر نسخة بساعات الذروة.',
  'exp.how_3': 'النطاق المعروض (فترة الثقة 95%) ناتج عن إعادة أخذ العينات من أيام أو فروع كاملة 2,000 مرة. إذا لم يشمل الصفر فالفرق حقيقي على الأرجح. "يلزم نحو N من الأيام" تقدير للوقت اللازم حتى يضيق النطاق بما يكفي للحكم.',
  'exp.privacy': 'الخصوصية: لا يُستورد من نقطة البيع إلا المجاميع لكل ساعة وفرع وصنف. لا تُقرأ أو تُحفظ أبدًا بيانات عميل أو طلب أو بطاقة أو إيصال.',
  'exp.edit_title': 'تعديل التجربة',
  'exp.form_intro': 'تستبدل التجربة عنصرًا في قائمة تشغيل بنسختين إلى أربع، وتقارن النتائج.',
  'exp.read_only': 'يمكنك عرض التجارب في مساحة العمل هذه، لا إنشاؤها.',
  'exp.approvals_on': 'تراجع مساحة العمل هذه التغييرات قبل وصولها إلى الشاشات، فلا يمكن للتجربة تبديل المحتوى من نفسها. أوقف الموافقات من الإعدادات لإجراء التجارب.',
  'exp.no_playlists': 'أنشئ قائمة تشغيل أولًا. تستبدل التجربة عنصرًا فيها.',
  'exp.f.name_ph': 'لافتة اللاتيه المثلج: الصورة أم السعر؟',
  'exp.f.where': 'ما تريد اختباره',
  'exp.f.where_hint': 'اختر قائمة التشغيل والعنصر الذي تحل النسخ محله أثناء التجربة.',
  'exp.f.slot': 'العنصر المستبدل',
  'exp.f.no_items': 'لا توجد في هذه القائمة صور أو فيديوهات أو أدوات.',
  'exp.f.screens_summary': 'الشاشات التي تعرض هذه القائمة: {screens}، في مواقع عددها {locations}.',
  'exp.f.no_screens': 'لا تعرض أي شاشة هذه القائمة الآن.',
  'exp.f.versions': 'النسخ',
  'exp.versions': 'النسخ',
  'exp.f.versions_hint': '‏A هي ما يُعرض الآن (المرجع). أضف النسخ التي تريد مقارنتها بها. أعطِ كلًا منها رمز QR متتبَّعًا لمقارنة المسحات.',
  'exp.f.add_version': 'إضافة نسخة',
  'exp.f.shows': 'تعرض',

  // ---- forecast ----
  'forecast.group.shows': 'تعرض',

  // ---- exp ----
  'exp.f.qr': 'رمز QR متتبَّع',
  'exp.f.control_hint': 'هذه هي النسخة المرجعية التي تُقارن بها البقية.',
  'exp.f.split': 'كيف تُقسَّم الشاشات',
  'exp.f.turn': 'مدة كل دور',
  'exp.f.hours_one': 'ساعة واحدة',
  'exp.f.hours_other': '{n} ساعة',
  'exp.f.hours_two': 'ساعتان',
  'exp.f.hours_few': '{n} ساعات',
  'exp.f.judge': 'كيف تُقيَّم',
  'exp.f.primary': 'النتيجة الرئيسية',
  'exp.f.secondary': 'إظهار أيضًا',
  'exp.f.no_pos': 'للتقييم بالمبيعات، اربط Square أو Shopify كمصدر بيانات أولًا.',
  'exp.f.pos_sources': 'المبيعات من',
  'exp.f.pos_scopes': 'تحتاج قراءة المبيعات إلى إذن إضافي للاتصال: ORDERS_READ في Square أو read_orders في Shopify.',
  'exp.f.items': 'هذه الأصناف فقط (اختياري)',
  'exp.f.items_ph': 'Iced Latte, ICED-L',
  'exp.f.items_hint': 'أسماء أو رموز SKU أو معرّفات من الكتالوج تفصل بينها فواصل. اتركه فارغًا لحساب كل المبيعات.',
  'exp.f.csv_label': 'اسم أرقامك',
  'exp.f.csv_label_ph': 'عدد الزبائن',
  'exp.f.window': 'احتساب المبيعات حتى',
  'exp.f.window_0': 'الساعة نفسها',
  'exp.f.window_n_one': 'ساعة واحدة بعدها',
  'exp.f.window_n_other': '{n} ساعة بعدها',
  'exp.f.window_n_two': 'ساعتين بعدها',
  'exp.f.window_n_few': '{n} ساعات بعدها',
  'exp.f.window_hint': 'تُستبعد الساعات التي كانت فيها نسختان على الشاشة ضمن هذه المدة بدلًا من التخمين.',
  'exp.f.baseline': 'المقارنة بما قبل التجربة',
  'exp.f.days_one': 'يوم واحد',
  'exp.f.days_other': '{n} يوم',
  'exp.f.days_two': 'يومان',
  'exp.f.days_few': '{n} أيام',
  'exp.f.days_many': '{n} يومًا',
  'exp.f.min_lift': 'أصغر فرق يهمك',
  'exp.f.end': 'تاريخ الانتهاء (اختياري)',
  'exp.back': 'العودة إلى التجارب',
  'exp.plays_one': 'عرض واحد',
  'exp.plays_other': '{n} مرة عرض',
  'exp.plays_two': 'عُرضت مرتين',
  'exp.plays_few': '{n} مرات عرض',
  'exp.not_started': 'لم تبدأ بعد. تظهر النتائج هنا أثناء التجربة.',
  'exp.start': 'بدء التجربة',
  'exp.stop': 'إيقاف التجربة',
  'exp.rollout': 'اعتماد هذه النسخة',
  'exp.confirm_start': 'هل تريد بدء التجربة الآن؟ تُنشر قائمة التشغيل وفيها النسخ.',
  'exp.confirm_stop': 'هل تريد إيقاف التجربة؟ يعود العنصر الأصلي إلى الشاشات، وتُحفظ النتائج.',
  'exp.confirm_rollout': 'هل تريد اعتماد {v} نهائيًا؟ تحل محل العنصر على كل الشاشات.',
  'exp.confirm_delete': 'هل تريد حذف التجربة "{name}" ونتائجها؟',
  'exp.started': 'التجربة جارية.',
  'exp.stopped': 'توقفت التجربة، وعاد العنصر الأصلي إلى الشاشات.',
  'exp.rolled_out': 'تم. أصبحت النسخة الفائزة على كل الشاشات.',
  'exp.rolled_out_note': 'اعتُمدت {v} وتُعرض الآن على كل الشاشات.',
  'exp.notice.restored_unpublished': 'انتهت التجربة وفي القائمة تغييرات غير منشورة. عاد العنصر الأصلي إلى الشاشات وإلى القائمة، وما زالت تغييراتك غير منشورة.',
  'exp.data_title': 'بيانات النتائج',
  'exp.sales_synced': 'آخر استيراد للمبيعات {when}.',
  'exp.sales_never': 'لم تُستورد مبيعات بعد.',
  'exp.sales_hint': 'تُستورد المبيعات كل ساعة أثناء التجربة. يقرأ أول استيراد أيضًا الأسابيع السابقة لها لمقارنة كل فرع بوضعه المعتاد.',
  'exp.import_now': 'استيراد المبيعات الآن',
  'exp.importing': 'جارٍ استيراد المبيعات…',
  'exp.imported': 'تم استيراد المبيعات.',
  'exp.csv_upload': 'رفع أرقامك (CSV)',
  'exp.csv_hint': 'الأعمدة: location وdate (‏2026-10-14) وhour (من 0 إلى 23 بالتوقيت المحلي) وvalue. صف لكل موقع وساعة.',
  'exp.csv_too_big': 'الملف أكبر من 2 ميجابايت. ارفع أيامًا أقل كل مرة.',
  'exp.csv_row': 'الصف {row}: {message}',
  'exp.csv_ok_one': 'تم استيراد صف واحد.',
  'exp.csv_ok_other': 'تم استيراد {n} صف.',
  'exp.csv_ok_two': 'تم استيراد صفين.',
  'exp.csv_ok_few': 'تم استيراد {n} صفوف.',
  'exp.csv_ok_many': 'تم استيراد {n} صفًا.',
  'exp.locations': 'المواقع',
  'exp.locations_hint': 'الشاشات ذات الموقع نفسه (يُحدد لكل شاشة) تُعد فرعًا واحدًا وتعرض دائمًا النسخة نفسها.',
  'exp.locations_hint_time': 'تعرض كل شاشة كل النسخ بالتناوب.',
  'exp.pos_all': 'كل المواقع',

  // ---- pos ----
  'pos.all_locations': 'كل المواقع',

  // ---- exp ----
  'exp.pos_online': 'الطلبات عبر الإنترنت',
  'exp.pos_load': 'البحث عن مواقع نقطة البيع',
  'exp.pos_save': 'حفظ المواقع',
  'exp.pos_saved': 'تم حفظ المواقع.',
  'exp.pos_hint': 'اربط كل موقع بفرعه في Square أو Shopify لتُحسب مبيعاته للنسخة التي يعرضها.',
  'exp.pos_found_one': 'عُثر على موقع واحد.',
  'exp.pos_found_other': 'عُثر على {n} موقع.',
  'exp.pos_found_two': 'عُثر على موقعين.',
  'exp.pos_found_few': 'عُثر على {n} مواقع.',
  'exp.pos_found_many': 'عُثر على {n} موقعًا.',
  'exp.what.item': 'من الصنف',
  'exp.what.all': 'من الأصناف',
  'exp.v.better.units': 'باعت {v} أكثر {what} بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.units': 'باعت {v} أقل {what} بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.better.revenue': 'حققت {v} إيرادات أكثر بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.revenue': 'حققت {v} إيرادات أقل بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.better.orders': 'حققت {v} طلبات أكثر بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.orders': 'حققت {v} طلبات أقل بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.better.scans': 'حصلت {v} على مسحات QR أكثر بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.scans': 'حصلت {v} على مسحات QR أقل بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.better.impressions': 'نظر إلى {v} عدد أكبر من الناس بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.impressions': 'نظر إلى {v} عدد أقل من الناس بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.better.dwell': 'نظر الناس إلى {v} مدة أطول بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.dwell': 'نظر الناس إلى {v} مدة أقصر بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.better.value': 'سجّلت {v} قيمة أعلى في {name} بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.worse.value': 'سجّلت {v} قيمة أدنى في {name} بنسبة {pct} (حقيقي على الأرجح: فترة الثقة 95% من {low} إلى {high})',
  'exp.v.no_difference': 'لا فرق حقيقيًا بين {v} و{c} (فترة الثقة 95% من {low} إلى {high}).',
  'exp.v.not_enough': 'لا توجد بيانات كافية بعد.',
  'exp.v.few_locations': 'تحتاج التجربة حسب الموقع إلى 3 فروع على الأقل لكل نسخة.',
  'exp.v.more_days_one': 'يلزم نحو يوم واحد آخر.',
  'exp.v.more_days_other': 'يلزم نحو {n} يوم آخر.',
  'exp.v.more_days_two': 'يلزم نحو يومين آخرين.',
  'exp.v.more_days_few': 'يلزم نحو {n} أيام أخرى.',
  'exp.v.more_days_many': 'يلزم نحو {n} يومًا آخر.',
  'exp.v.many_days': 'أي فرق صغير، وقد يستغرق الحكم أشهرًا.',
  'exp.v.so_far': '‏{v} حتى الآن: {pct}.',
  'exp.r.primary': 'النتيجة الرئيسية: {metric}',
  'exp.r.secondary': 'أيضًا: {metric}',
  'exp.r.days_one': 'بيانات يوم واحد',
  'exp.r.days_other': 'بيانات {n} يوم',
  'exp.r.days_two': 'بيانات يومين',
  'exp.r.days_few': 'بيانات {n} أيام',
  'exp.r.days_many': 'بيانات {n} يومًا',
  'exp.r.exposure_hours': 'الساعات على الشاشة',
  'exp.r.total': 'الإجمالي',
  'exp.r.per_hour': 'لكل ساعة على الشاشة',
  'exp.r.per_screen_hour': 'لكل ساعة على الشاشة',
  'exp.r.per_look': 'الثواني لكل نظرة',
  'exp.r.index': 'مقارنة بالمعتاد (1 = المعتاد)',
  'exp.r.per_location_day': 'لكل فرع في اليوم',
  'exp.r.vs_control': 'مقارنة بـ A',
  'exp.r.control': 'المرجع',
  'exp.r.adjusted_note': 'يُقارن كل فرع بمبيعاته في الساعات نفسها قبل التجربة، فلا يكون للفروع الأكبر وزن أكبر.',
  'exp.r.welch': '‏{v}: اختبار Welch t = {t} (df {df})، فترة الثقة 95% من {low} إلى {high}، للاطلاع.',
  'exp.r.baseline': 'المعتاد في اليوم',
  'exp.note.no_baseline': 'لا توجد مبيعات من قبل التجربة، فتُقارن الفروع كما هي. قد يجعل فرع مزدحم نسخته تبدو أفضل.',
  'exp.note.qr_missing_link': 'بعض النسخ بلا رمز QR متتبَّع، فلا يمكن مقارنة مسحاتها.',
  'exp.note.no_audience': 'لا توجد أعداد للجمهور من هذه الشاشات بعد.',
  'exp.g.title': 'الفحوص',
  'exp.g.no_exposure': 'لم تُعرض {v} على أي شاشة بعد. تحقق من اتصال الشاشات.',
  'exp.g.weekday_balanced': 'حصلت كل نسخة على نصيب عادل من كل أيام الأسبوع.',
  'exp.g.weekday_imbalance': 'لم تحصل النسخ على وقت متساوٍ في كل أيام الأسبوع (الفرق حتى {pct})، وغالبًا لأن شاشات كانت مطفأة. واصل التجربة.',
  'exp.g.window_too_long': 'مدة احتساب المبيعات تساوي مدة كل دور، فتختلط نسختان في معظم الساعات.',
  'exp.g.baseline_balanced': 'كانت مبيعات فروع كل نسخة متقاربة قبل التجربة.',
  'exp.g.baseline_imbalance': 'كانت مبيعات فروع كل نسخة مختلفة قبل التجربة (حتى {pct}). النتيجة تراعي ذلك بالفعل.',
  'exp.g.no_baseline': 'لا توجد مبيعات من قبل التجربة: قد تبدو الفروق بين الفروع كأنها فرق بين النسخ.',
  'exp.g.sales_error': 'فشل آخر استيراد للمبيعات: {message}',
  'exp.g.sales_stale': 'آخر استيراد للمبيعات كان {when}.',

  // ---- feedback ----
  'feedback.link': 'إرسال رأيك',
  'feedback.q.first_pair': 'أول شاشة لك متصلة الآن. ما مدى سهولة ذلك؟',
  'feedback.q.trial_day7': 'مرّ أسبوع: كيف تجد ScreenTinker؟',
  'feedback.q.trial_ended': 'انتهت تجربتك. ما الذي منعك من المتابعة؟',
  'feedback.q.cancelled': 'ألغيت اشتراكك. ما السبب؟',
  'feedback.q.paid': 'شكرًا لاختيارك ScreenTinker. كيف تسير الأمور، ولماذا اخترته؟',
  'feedback.q.general': 'كيف تجد ScreenTinker؟',
  'feedback.scale': 'التقييم من 1 إلى 5',
  'feedback.scale_low': 'ليس جيدًا',
  'feedback.scale_high': 'جيد جدًا',
  'feedback.comment': 'هل هناك ما يجب أن نعرفه؟ ما الذي يجعله أفضل؟',
  'feedback.comment_why': 'ما الذي كان سيغيّر رأيك؟',
  'feedback.empty': 'اختر تقييمًا أو اكتب بضع كلمات أولًا.',
  'feedback.thanks': 'شكرًا لك. نقرأ كل إجابة.',
  'feedback.failed': 'تعذّر إرسال رأيك. حاول من جديد.',
  'feedback.reason.price': 'السعر',
  'feedback.reason.missing_feature': 'تنقصه ميزة أحتاجها',
  'feedback.reason.hardware': 'لم يعمل مع شاشاتي',
  'feedback.reason.too_complex': 'إعداده معقد جدًا',
  'feedback.reason.didnt_work': 'شيء ما لم يعمل',
  'feedback.reason.just_testing': 'كنت أجرّبه فقط',
  'feedback.reason.switched': 'انتقلت إلى بديل آخر',
  'feedback.reason.project_ended': 'انتهى المشروع',
  'feedback.reason.easy_setup': 'سهل الإعداد',
  'feedback.reason.hardware_support': 'يعمل مع الشاشات التي لدي',
  'feedback.reason.features': 'الميزات',
  'feedback.reason.open_source': 'مفتوح المصدر',
  'feedback.reason.other': 'سبب آخر',

  // ---- forecast ----
  'forecast.tab': 'معاينة في وقت…',
  'forecast.tab_tip': 'اختر أي تاريخ ووقت لترى بالضبط ما ستعرضه هذه الشاشة حينها، ولماذا.',
  'forecast.intro': 'اختر لحظة لترى ما ستعرضه هذه الشاشة حينها، وفق القواعد نفسها التي تتبعها. الأوقات بالتوقيت المحلي للشاشة.',
  'forecast.when': 'التاريخ والوقت عند الشاشة',
  'forecast.tz': 'المنطقة الزمنية للشاشة: {tz}',
  'forecast.tz_unknown': 'لم تُبلغ هذه الشاشة عن منطقتها الزمنية، فتُستخدم ساعة الخادم.',
  'forecast.server_clock': 'ساعة الخادم',
  'forecast.quick.tomorrow9': 'غدًا 9:00',
  'forecast.quick.monday9': 'الاثنين القادم 9:00',
  'forecast.weather.current': 'كما هو الآن',
  'forecast.weather.storm': 'عاصفة',
  'forecast.range': 'نطاق المخطط الزمني',
  'forecast.range.week': '7 أيام',
  'forecast.range_week_of': '7 أيام من {day}',
  'forecast.timeline': 'ما تعرضه هذه الشاشة عبر الوقت. اختر جزءًا للانتقال إليه.',
  'forecast.seg.nothing': 'لا يوجد ما يُعرض',
  'forecast.frame_title': 'معاينة هذه الشاشة في الوقت المختار',
  'forecast.frame_note': 'تعرض المعاينة المحتوى المستحق في تلك اللحظة. ما يتغير خلالها (كبداية فترة جديدة) يظهر عند تحريك الوقت.',
  'forecast.overlay.off': 'الشاشة مطفأة في هذا الوقت (جدول الطاقة).',
  'forecast.overlay.nothing': 'لا يوجد ما يُعرض في هذا الوقت.',
  'forecast.head.playing': 'تعرض "{playlist}" ({source}).',
  'forecast.head.off': 'الشاشة مطفأة حسب جدول الطاقة.',
  'forecast.head.nothing': 'لا تُعرض أي قائمة تشغيل في هذا الوقت.',
  'forecast.playing_count_one': 'يُعرض عنصر واحد من {total}.',
  'forecast.playing_count_other': 'يُعرض {n} من {total} من العناصر.',
  'forecast.source.schedule': 'من جدول',
  'forecast.source.device': 'مختارة لهذه الشاشة',
  'forecast.source.group': 'من مجموعتها',
  'forecast.source.wall': 'من جدار الفيديو',
  'forecast.source.corporate': 'حددها المقر الرئيسي',
  'forecast.source.none': 'لا شيء معيّن',
  'forecast.untitled': 'جدول بلا عنوان',
  'forecast.no_schedules': 'لا توجد جداول تسري على هذه الشاشة.',
  'forecast.scope.device': 'هذه الشاشة',
  'forecast.scope.group': 'مجموعة',
  'forecast.scope.wall': 'جدار الفيديو',
  'forecast.schedule.won': 'الجدول "{title}" ({scope}، الأولوية {priority}) سارٍ وله الأولوية: يعرض "{playlist}".',
  'forecast.schedule.outranked': 'الجدول "{title}" ({scope}، الأولوية {priority}) سارٍ أيضًا لكن غيره يسبقه: جداول الشاشة تسبق جداول المجموعة، ثم الأولوية الأعلى، ثم الأقدم.',
  'forecast.schedule.mandate_overrides': 'الجدول "{title}" سارٍ، لكن قائمة المقر الرئيسي تسبق كل جدول على هذه الشاشة.',
  'forecast.schedule.not_started': 'لم يبدأ الجدول "{title}" بعد.',
  'forecast.schedule.ended': 'انتهى الجدول "{title}".',
  'forecast.schedule.wrong_day': 'لا يعمل الجدول "{title}" في هذا اليوم.',
  'forecast.schedule.outside_hours': 'الجدول "{title}" خارج ساعاته في هذا الوقت ({tz}).',
  'forecast.fallback.mandate': 'حدد المقر الرئيسي لهذه الشاشة عرض "{playlist}". يسبق ذلك الجداول والمجموعات واختيار الشاشة نفسها.',
  'forecast.fallback.mandate_dark': 'حدد المقر الرئيسي ألا تعرض هذه الشاشة شيئًا.',
  'forecast.fallback.none_chosen': 'هذه الشاشة مضبوطة على عدم عرض شيء، ولا يوجد جدول سارٍ.',
  'forecast.fallback.device_override': 'لا يوجد جدول سارٍ، فتُعرض القائمة المختارة لهذه الشاشة: "{playlist}".',
  'forecast.fallback.device_unclassified': 'لا تسري قائمة من جدول أو جدار أو مجموعة، فتُعرض قائمة الشاشة نفسها: "{playlist}".',
  'forecast.fallback.wall': 'لا يوجد جدول سارٍ، فيقرر جدار الفيديو "{wall}": ‏"{playlist}".',
  'forecast.fallback.wall_outranked': 'لجدار الفيديو "{wall}" القائمة "{playlist}"، لكن اختيار هذه الشاشة نفسها يسبقه.',
  'forecast.fallback.group': 'لا يوجد جدول سارٍ، فتقرر المجموعة "{group}" (الأولوية {priority}): ‏"{playlist}".',
  'forecast.fallback.group_outranked': 'للمجموعة "{group}" القائمة "{playlist}"، لكن خيارًا أعلى يسبقها.',
  'forecast.fallback.group_lower': 'للمجموعة "{group}" (الأولوية {priority}) القائمة "{playlist}" أيضًا، لكن مجموعة أعلى أولوية أو أقدم تسبقها.',
  'forecast.fallback.nothing_assigned': 'لا شيء معيّن لهذه الشاشة.',
  'forecast.no_items': 'لا يوجد محتوى.',
  'forecast.unnamed': 'بلا اسم',
  'forecast.item.plays': 'يُعرض',
  'forecast.item.expired': 'يتم تخطيه: انتهت صلاحيته في {at}',
  'forecast.item.not_started': 'يتم تخطيه: يبدأ {from}',
  'forecast.item.ended': 'يتم تخطيه: انتهى {until}',
  'forecast.item.daypart': 'يتم تخطيه: خارج أيامه وأوقاته',
  'forecast.item.condition': 'يتم تخطيه: شرط "العرض عندما" غير متحقق (البيانات الحالية)',
  'forecast.item.disabled': 'يتم تخطيه: متوقف',
  'forecast.skip.unsupported': 'لا يُرسل: لا يستطيع هذا المشغّل عرضه ({cap})',
  'forecast.skip.weather': 'لا يُرسل: شرط الطقس غير متحقق',
  'forecast.skip.geo': 'لا يُرسل: هذه الشاشة خارج منطقة العنصر',
  'forecast.not_on_player': 'غير مدعوم على هذا المشغّل',
  'forecast.may_not_play': 'قد لا يُعرض هنا',
  'forecast.may_not_play_tip': 'لم يذكر هذا المشغّل أنه يدعم {cap}.',
  'forecast.triggers': 'ما قد يقاطع العرض',
  'forecast.triggers_note': 'يمكن لهذه المشغّلات الشرطية أن تظهر فوق المحتوى في أي لحظة، لذا لا تدخل في التوقع.',
  'forecast.trigger_emergency': 'طوارئ',
  'forecast.note.offline': 'هذه الشاشة غير متصلة. ستعرض هذا عند عودتها.',
  'forecast.note.tz_assumed': 'لم تُبلغ هذه الشاشة عن منطقتها الزمنية، فالأوقات حسب ساعة الخادم.',
  'forecast.note.power_ignored': 'يسري جدول طاقة، لكن هذا المشغّل لا يستطيع إطفاء شاشته فتبقى تعمل.',
  'forecast.note.default_content': 'عند عدم وجود غيره، تعرض الشاشة محتوى الاستعداد "{name}".',
  'forecast.note.live_emergency': 'يوجد الآن تنبيه طوارئ على هذه الشاشة. لا يدخل في التوقع.',
  'forecast.note.live_cap': 'يوجد الآن تنبيه عام على هذه الشاشة. لا يدخل في التوقع.',
  'forecast.note.live_automation': 'بدّلت الأتمتة الآن قائمة هذه الشاشة. لا يدخل ذلك في التوقع.',
  'forecast.note.mismatch': 'تعذّر تأكيد نتيجة التوقع بمقارنتها بالشاشة الفعلية. يرجى الإبلاغ عن ذلك.',
  'forecast.note.weather_current': 'تستخدم شروط الطقس آخر قراءة ({weather})، فالطقس القادم غير معروف.',
  'forecast.note.weather_assumed': 'تفترض شروط الطقس: {weather}.',
  'forecast.group.title': 'المقارنة بمجموعة كاملة في هذه اللحظة',
  'forecast.group.pick': 'اختر مجموعة…',
  'forecast.group.local': 'التوقيت المحلي',
  'forecast.group.why': 'السبب',
  'forecast.group.by_schedule': 'الجدول "{title}"',
  'forecast.group.empty': 'لا توجد شاشات في هذه المجموعة.',
  'forecast.group.error': 'تعذّر حساب هذه.',
  'forecast.group.truncated': 'تظهر أول 200 شاشة فقط.',
  'forecast.skip.experiment': 'لا يُرسل: تُعرض نسخة أخرى من هذه التجربة على هذه الشاشة',

  // ---- home_assistant ----
  'home_assistant.steps_title': 'ربط Home Assistant في ثلاث خطوات',
  'home_assistant.step1': 'في Home Assistant افتح ملفك الشخصي (Profile)، وانتقل إلى تبويب Security، وأنشئ رمز وصول طويل الأجل (long-lived access token). سمّه Screens مثلًا وانسخه.',
  'home_assistant.step2': 'الصقه أدناه مع العنوان الذي تفتح به Home Assistant.',
  'home_assistant.step3': 'اكتب الكيانات التي تريد عرضها، واحدًا في كل سطر (تجد معرّفاتها في Settings ← Devices & services ← Entities)، ثم اضغط على "اختبار ومعاينة".',
  'home_assistant.url': 'عنوان Home Assistant',
  'home_assistant.url_hint': 'إذا كان Home Assistant على شبكتك الخاصة فيجب أن يسمح به مسؤول الخادم أولًا (OUTBOUND_ALLOW_HOSTS).',
  'home_assistant.token_hint': 'يُستخدم فقط لقراءة حالات الكيانات المذكورة أدناه، ولا يُرسل أبدًا إلا إلى هذا العنوان.',
  'home_assistant.entities': 'الكيانات المعروضة',
  'home_assistant.entities_hint': 'معرّف كيان في كل سطر، حتى 40. لا يُقرأ غيرها ولا يُعرض شيء آخر من Home Assistant. إذا زادت على 10 يكون التحديث كل 5 دقائق أو أكثر.',
  'home_assistant.interval_too_short': 'مع أكثر من 10 كيانات يجب ألا يقل فاصل التحديث عن 5 دقائق: تستعلم كل مزامنة من Home Assistant مرة لكل كيان.',
  'home_assistant.secret_note': 'يُحفظ الرمز مشفّرًا ولا يظهر مرة أخرى، ولا حتى لك. تستطيع رموز Home Assistant فعل كل ما يستطيعه مستخدمك، فيُفضّل إنشاء مستخدم مخصص لشاشاتك.',
  'home_assistant.token_required': 'الصق رمز الوصول طويل الأجل.',
  'home_assistant.entities_required': 'اكتب معرّف كيان واحدًا على الأقل، مثل sensor.kitchen_temperature.',
  'home_assistant.n_entities': 'الكيانات: {n}',
  'home_assistant.hl_missing': 'لم يُعثر على: {ids}',
  'home_assistant.hl_all_found': 'عُثر عليها كلها',

  // ---- imp ----
  'imp.title': 'استيراد مؤسسة',
  'imp.move.import_btn': 'استيراد مؤسسة',
  'imp.subtitle': 'انقل إلى هذا الخادم مؤسسة صُدّرت من خادم ScreenTinker آخر.',
  'imp.title_server': 'استيراد الخادم كله',
  'imp.server.import_btn': 'استيراد الخادم كله',
  'imp.subtitle_server': 'استعد كل المؤسسات من تصدير كامل للخادم.',
  'imp.admins_only': 'لا يستورد المؤسسة إلا مالكوها ومسؤولوها.',
  'imp.platform_only': 'لا يستورد خادمًا كاملًا إلا مسؤول المنصة.',
  'imp.recent': 'عمليات الاستيراد الأخيرة',

  // ---- migrate ----
  'migrate.recent': 'عمليات الاستيراد الأخيرة',

  // ---- imp ----
  'imp.start_again': 'البدء من جديد',
  'imp.step.bring': 'الجلب',
  'imp.step.check': 'الفحص',
  'imp.step.choose': 'الاختيار',
  'imp.step.people': 'الأشخاص',
  'imp.check.members': 'الأشخاص',
  'imp.cat.members': 'الأشخاص',
  'imp.status.receiving': 'بانتظار الرفع',
  'imp.status.fetching': 'جارٍ التنزيل',
  'imp.status.scanning': 'جارٍ الفحص',
  'imp.status.scanned': 'جاهز للاستيراد',

  // ---- migrate ----
  'migrate.status.scanned': 'جاهز للاستيراد',

  // ---- imp ----
  'imp.status.refused': 'مرفوض',
  'imp.handover.status.refused': 'مرفوض',
  'imp.status.restoring': 'جارٍ الاستيراد',
  'imp.restore.title': 'جارٍ الاستيراد',

  // ---- migrate ----
  'migrate.status.running': 'جارٍ الاستيراد',

  // ---- imp ----
  'imp.status.failed': 'فشل (تم التراجع)',
  'imp.status.partial': 'استُورد جزئيًا',
  'imp.status.interrupted': 'توقف قبل اكتماله',

  // ---- migrate ----
  'migrate.status.interrupted': 'توقف قبل اكتماله',

  // ---- imp ----
  'imp.bring.title': 'كيف تريد جلب ملف التصدير؟',
  'imp.bring.desc': 'تصدير المؤسسة هو ملف zip يُنشأ على الخادم القديم من الإعدادات ← البيانات والخصوصية ← تصدير المؤسسة.',
  'imp.bring.desc_server': 'تصدير الخادم الكامل هو ملف zip يُنشأ على الخادم القديم من المنصة ← البيانات والخصوصية ← تصدير الخادم كله.',
  'imp.bring.pull': 'جلبه من الخادم القديم',
  'imp.bring.pull_desc': 'الأنسب للمؤسسات الكبيرة: الصق رابط تنزيل التصدير فينزّله هذا الخادم مباشرة.',
  'imp.bring.upload': 'رفع الملف',
  'imp.bring.upload_desc': 'اختر ملف zip من هذا الجهاز. إذا انقطع الاتصال يُستأنف من حيث توقف.',
  'imp.bring.disk': 'من مجلد الاستيراد على هذا الخادم',
  'imp.bring.disk_desc': 'للملفات الكبيرة جدًا والتعافي من الكوارث: ملف zip نُسخ إلى هذا الخادم بـ scp أو rsync.',
  'imp.bring.recovery': 'لا يلزم أن يكون الخادم القديم موجودًا: يكفي للرفع ملف zip نزّلته سابقًا.',
  'imp.pull.label': 'رابط تنزيل التصدير',
  'imp.pull.help': 'على الخادم القديم: الإعدادات ← البيانات والخصوصية، جهّز تصدير المؤسسة ثم انسخ رابط تنزيله (يعمل 15 دقيقة).',
  'imp.pull.help_server': 'على الخادم القديم: المنصة ← البيانات والخصوصية ← تصدير الخادم كله، ثم انسخ رابط التنزيل (يعمل 15 دقيقة).',
  'imp.pull.go': 'جلب',
  'imp.upload.desc': 'اختر ملف zip للتصدير.',
  'imp.upload.resume': 'توقف رفع {name} قبل اكتماله. اختر الملف نفسه للمتابعة من حيث توقف.',
  'imp.upload.choose': 'اختيار الملف',
  'imp.upload.not_same': 'هذا ليس الملف نفسه (حجمه مختلف).',
  'imp.upload.sending': 'جارٍ الرفع: {done} من {total}',
  'imp.disk.desc': 'ملفات zip في مجلد الاستيراد على هذا الخادم:',
  'imp.disk.none': 'لا توجد ملفات zip هناك بعد. انسخ التصدير إلى المجلد ثم عد إلى هنا.',
  'imp.disk.use': 'استخدام هذا الملف',
  'imp.fetch.title': 'جارٍ التنزيل من الخادم القديم',
  'imp.fetch.progress': 'تم تنزيل {done} من {total} من {host}',
  'imp.scan.title': 'جارٍ فحص التصدير',
  'imp.scan.progress': 'فُحص {done} من {total} من الأجزاء',
  'imp.scan.desc': 'يُفحص كل جزء بمقارنته بقائمة التحقق داخل التصدير قبل كتابة أي شيء.',
  'imp.interrupted.title': 'توقف التنزيل',
  'imp.interrupted.desc': 'الصق رابط تنزيل جديدًا للتصدير نفسه للمتابعة من حيث توقف.',
  'imp.refused.title': 'لا يمكن استيراد هذا التصدير',
  'imp.refused.desc': 'لم يُكتب شيء. إذا كان الملف تالفًا فصدّر المؤسسة من جديد على الخادم القديم.',
  'imp.check.title': 'محتويات {name}',
  'imp.check.exported': 'صُدّر {when}.',
  'imp.check.items': 'كل ما عدا ذلك',
  'imp.check.media': 'الوسائط المطلوب تخزينها',
  'imp.check.plan_room': 'المساحة المتبقية في خطتك',
  'imp.check.disk_free': 'المساحة الحرة على قرص هذا الخادم',
  'imp.check.screens_room': 'الشاشات في خطتك',
  'imp.check.screens_value': '{now} الآن + {add} مستوردة، من {limit}',
  'imp.check.fits': 'يتسع لها.',
  'imp.check.no_fit': 'لا يتسع لها هنا.',
  'imp.check.reason.plan_storage': 'تحتاج إلى مساحة أكبر مما تسمح به خطتك.',
  'imp.check.reason.disk': 'لا توجد على هذا الخادم مساحة قرص كافية.',
  'imp.check.reason.plan_devices': 'فيها شاشات أكثر مما تسمح به خطتك.',
  'imp.check.not_title': 'ما لن يُنقل، ولماذا',
  'imp.check.not_desc': 'بعض الأشياء تخص الخادم القديم، أو هي بيانات اعتماد لا تغادر الخادم أبدًا.',
  'imp.check.passkeys': 'مفاتيح المرور: مرتبطة بعنوان الخادم القديم. يدخل الأشخاص بكلمة المرور أو تسجيل الدخول الموحّد، ثم يضيفون مفتاح مرور من جديد.',
  'imp.check.secrets': 'كلمات المرور والرموز والمفاتيح: لا تُصدَّر أبدًا. تصل التكاملات متوقفة حتى تعيد ربطها.',
  'imp.check.reconnect_title': 'ما تحتاج إلى إعادة ربطه',
  'imp.cat.signs': 'اللافتات',
  'imp.cat.alerts': 'التنبيهات',
  'imp.cat.integrations': 'التكاملات',
  'imp.cat.history': 'سجل الإصدارات',
  'imp.cat.audit': 'سجل النشاط',
  'imp.cat.outbound': 'سجل الاتصالات الصادرة',
  'imp.choose.title': 'أين تريد وضعها؟',
  'imp.choose.new': 'مؤسسة جديدة (ستكون مالكها)',
  'imp.choose.existing': 'مؤسسة فارغة لديك',
  'imp.choose.no_empty': 'لا توجد مؤسسة فارغة لديك.',
  'imp.choose.history': 'السجلات المطلوب جلبها',
  'imp.choose.proof': 'إثبات العرض وسجل الشاشات (الصفوف: {n})',
  'imp.choose.versions': 'سجل الإصدارات والموافقات والتنبيهات (الصفوف: {n})',
  'imp.choose.audit': 'سجل النشاط كسجل للقراءة فقط (الصفوف: {n})',
  'imp.choose.never_overwrites': 'لا يغيّر الاستيراد أبدًا شيئًا موجودًا هنا: يصل كل شيء بمعرّفات جديدة إلى جانب ما لديك.',
  'imp.restore.progress': '{done} من {total} من الصفوف ({table})',
  'imp.restore.server_progress': 'المؤسسات المكتملة: {done}',
  'imp.restore.desc': 'يمكنك مغادرة هذه الصفحة وسيستمر الاستيراد. إذا فشل يُتراجع عنه تلقائيًا.',
  'imp.failed.title': 'فشل الاستيراد وتم التراجع عنه',
  'imp.failed.desc': 'لم يبقَ شيء مما كتبه. يمكنك المحاولة من جديد.',
  'imp.partial.title': 'توقف الاستيراد قبل اكتماله',
  'imp.partial.desc': 'استُورد جزء من المؤسسة وتعذّرت إزالته تلقائيًا. احذفه ثم حاول من جديد.',
  'imp.partial.delete': 'حذف المؤسسة غير المكتملة',
  'imp.done.title': 'تم الاستيراد',
  'imp.done.summary': 'الشاشات {screens}، والدعوات {invites}. ادعُ الآن فريقك وانقل شاشاتك وأعد ربط تكاملاتك.',
  'imp.done.open': 'فتح المؤسسة',
  'imp.people.title': 'دعوة فريقك',
  'imp.people.desc': 'يحتفظ كل شخص بدوره السابق. من لديه حساب هنا ينضم عند القبول، ولا يتغير شيء آخر في حسابه.',
  'imp.people.send': 'إرسال الدعوات بالبريد',
  'imp.people.sent': 'رسائل الدعوة المرسلة: {n}',
  'imp.people.no_email': 'لا يرسل هذا الخادم البريد: انسخ كل رابط وأرسله بنفسك.',
  'imp.people.none': 'لا يوجد شخص آخر لدعوته.',
  'imp.role.workspace_admin': 'مسؤول مساحة العمل',
  'imp.role.org_owner': 'مالك المؤسسة',
  'imp.role.org_member': 'عضو المؤسسة',
  'imp.screens.title': 'نقل شاشاتك',
  'imp.screens.desc': 'تحتفظ شاشاتك بأسمائها ومجموعاتها وقوائمها وجداولها وإعداداتها. كل ما يلزم هو توجيهها إلى هذا الخادم بإحدى الطرق التالية:',
  'imp.screens.way_handover': 'إذا كان الخادم القديم ما زال يعمل: نزّل ملف التسليم، ثم افتح على الخادم القديم الإعدادات ← البيانات والخصوصية ← إرسال شاشاتك إلى خادم جديد. تنتقل الشاشات المتصلة تلقائيًا.',
  'imp.screens.way_dns': 'إذا أمكن توجيه عنوان الخادم القديم إلى هذا الخادم (DNS)، تعود شاشات Android من نفسها.',
  'imp.screens.way_link': 'لمشغّل الويب أو الكشك: افتح رابطه على الشاشة.',
  'imp.screens.way_pair': 'تعرض أي شاشة أخرى رمز إقران عند وصولها إلى هذا الخادم: اكتبه بجانب الشاشة أدناه.',
  'imp.screens.download': 'تنزيل ملف التسليم',
  'imp.screens.downloaded': 'تم التنزيل. احتفظ به بسرية: يتيح للشاشة الانضمام كإحدى شاشاتك. احذفه بعد استخدامه.',
  'imp.screens.col.link': 'رابط المشغّل',
  'imp.screens.col.pair': 'رمز الإقران',
  'imp.screens.fingerprint': 'تعود من نفسها',
  'imp.screens.pair': 'إقران',

  // ---- migrate ----
  'migrate.ph_pair': 'إقران',

  // ---- imp ----
  'imp.screens.paired': 'تم الإقران: عادت الشاشة بكل ما كان لديها.',
  'imp.screens.none': 'لا توجد شاشات في هذا التصدير.',
  'imp.reconnect.title': 'إعادة ربط التكاملات',
  'imp.reconnect.desc': 'لا تغادر أسرارها الخادم أبدًا، لذا وصلت متوقفة. حدد كلًا منها بعد إنجازه.',
  'imp.reconnect.sso': 'تسجيل الدخول الموحّد "{name}": أدخل سر العميل ثم فعّله (الإعدادات ← تسجيل الدخول الموحّد).',
  'imp.reconnect.sso_domain': 'وثّق النطاق {name} من جديد.',
  'imp.reconnect.m365': 'Microsoft 365: أدخل سر العميل للتطبيق من جديد.',
  'imp.reconnect.canva': 'Canva: أدخل سر العميل من جديد ثم أعد الربط.',
  'imp.reconnect.bi': 'اتصال لوحات البيانات "{name}": أدخل بيانات اعتماده من جديد.',
  'imp.reconnect.social': 'حساب التواصل الاجتماعي "{name}": أعد ربطه.',
  'imp.reconnect.rooms': 'اتصال غرف الاجتماعات "{name}": أدخل بيانات اعتماده من جديد.',
  'imp.reconnect.storage': 'حاوية التخزين "{name}": اضبطها من جديد إذا أردت حفظ الوسائط في حاوية.',
  'imp.reconnect.automation_hook': 'رابط الأتمتة "{name}": بدّله لتحصل على عنوان جديد وحدّث النظام الذي يستدعيه.',
  'imp.reconnect.api_token': 'رمز API ‏"{name}": أنشئ رمزًا جديدًا وحدّث النظام الذي كان يستخدمه.',
  'imp.reconnect.webhook': 'Webhook صادر: اشترك من جديد برمز API جديد.',
  'imp.reconnect.scim': 'SCIM: أنشئ رمزًا جديدًا وأعطِ مزوّد الهوية عنوان هذا الخادم.',
  'imp.reconnect.ai': 'الذكاء الاصطناعي ({name}): أدخل مفتاح API من جديد.',
  'imp.reconnect.room_calendar': 'الغرفة "{name}": أدخل عنوان التقويم من جديد.',
  'imp.reconnect.cloud_folder': 'المجلد السحابي "{name}": أعد ربط Microsoft 365 ثم فعّله.',
  'imp.reconnect.trigger': 'المشغّل الشرطي "{name}": انسخ عنوانه الجديد إلى النظام الذي يشغّله.',
  'imp.reconnect.queue': 'طابور الرقم الحالي "{name}": له روابط جديدة هنا. اطبع رمز QR الجديد وأعطِ الموظفين رابطهم الجديد (الرقم الحالي).',
  'imp.reconnect.curbside': 'موقع الاستلام "{name}": له روابط جديدة هنا. اطبع رموز QR الجديدة وأعطِ الموظفين رابطهم الجديد (الاستلام من السيارة).',
  'imp.reconnect.data_source': 'مصدر البيانات "{name}" ({type}): أدخل بيانات اعتماده من جديد.',
  'imp.reconnect.passkeys': 'مفاتيح المرور: يضيف كل شخص مفتاحه من جديد بعد الدخول هنا.',
  'imp.move.title': 'الانتقال إلى خادم آخر',
  'imp.move.desc': 'تنتقل من استضافة مشتركة إلى خادمك، أو بين خادمين؟ صدّر المؤسسة من هنا ثم استوردها على الخادم الآخر. ويمكن لشاشاتك أن تتبعها.',
  'imp.handover.btn': 'إرسال شاشاتك إلى خادم جديد',
  'imp.handover.desc': 'اختر ملف التسليم الذي أعطاك إياه الخادم الجديد بعد استيراد هذه المؤسسة. تُبلَّغ كل شاشة متصلة مذكورة فيه بالانتقال إلى الخادم الجديد.',
  'imp.handover.choose': 'اختيار ملف التسليم',
  'imp.handover.bad_file': 'هذا ليس ملف تسليم شاشات.',
  'imp.handover.confirm_title': 'هل تريد إرسال الشاشات ({n}) إلى {server}؟',
  'imp.handover.confirm_desc': 'تتأكد كل شاشة من وصولها إلى العنوان الجديد قبل الانتقال. لا تنتقل الشاشات غير المتصلة الآن، فأقرنها على الخادم الجديد.',
  'imp.handover.understand': 'أفهم أن هذه الشاشات ستغادر هذا الخادم.',
  'imp.handover.send': 'إرسال الشاشات',
  'imp.handover.sent': 'أُبلغت {n} من {total} من الشاشات بالانتقال.',
  'imp.handover.after': 'راجع قائمة "نقل شاشاتك" على الخادم الجديد: تظهر كل شاشة كمنقولة عند وصولها.',
  'imp.handover.status.sent': 'تنتقل الآن',
  'imp.handover.status.relayed': 'تنتقل الآن',
  'imp.handover.status.unsupported': 'لا تستطيع الانتقال من نفسها',
  'imp.handover.status.not_found': 'ليست في هذه المؤسسة',
  'imp.server.title': 'تصدير الخادم كله أو استيراده',
  'imp.server.desc': 'كل المؤسسات في ملف واحد، مع الحسابات وإعدادات الخادم التي يمكن نقلها بأمان. استعده على خادم آخر، أو احتفظ به للتعافي من الكوارث.',
  'imp.server.export_btn': 'تصدير الخادم كله',
  'imp.server.include_settings': 'تضمين الخطط وإعدادات التطبيق وكتالوجات القوالب (دون الأسرار أبدًا)',
  'imp.server.orgs': 'المؤسسات: {n}',
  'imp.server.link_copied': 'تم نسخ رابط التنزيل. يعمل 15 دقيقة.',
  'imp.server.disk_hint': 'للخوادم الكبيرة جدًا، انسخ الملف إلى مجلد الاستيراد على الخادم الجديد (DATA_DIR/imports) واختره من هناك.',
  'imp.server.check_title': 'المؤسسات في هذا التصدير: {n}',
  'imp.server.accounts': 'الحسابات: {n}، منها مسؤولو المنصة: {admins}.',
  'imp.server.org_line': 'مساحات العمل {ws} · الشاشات {screens} · الأشخاص {members} · {size}',
  'imp.server.restore_settings': 'استعادة الخطط وإعدادات التطبيق وكتالوجات القوالب غير الموجودة على هذا الخادم',
  'imp.server.users_note': 'تُنشأ الحسابات من جديد دون كلمات مرور: يحدد كل شخص كلمته من "نسيت كلمة المرور" أو من رابط تعطيه له. وتعود أدوار المنصة أيضًا.',
  'imp.server.go': 'استعادة كل المؤسسات',
  'imp.server.done_all': 'تمت استعادة كل المؤسسات.',
  'imp.server.done_some': 'تعذّرت استعادة بعض المؤسسات ({n})، واستُعيدت البقية.',
  'imp.server.retrying': 'جارٍ استعادتها من جديد',
  'imp.server.accounts_desc': 'الحسابات الجديدة بلا كلمة مرور بعد. أعطِ كل شخص رابطًا لتحديدها (يعمل ساعة)، أو اطلب منه استخدام "نسيت كلمة المرور".',
  'imp.server.password_link': 'نسخ رابط تحديد كلمة المرور',
  'imp.server.password_copied': 'تم نسخ رابط تحديد كلمة المرور. يعمل ساعة واحدة.',

  // ---- lanfence ----
  'lanfence.title': 'الشبكات الموثوقة',
  'lanfence.intro': 'بعض الطلبات تغيّر أشياء دون تسجيل دخول: نظام تحكم يشغّل مشغّلًا شرطيًا، أو رابط أتمتة وارد، أو شاشة غرفة تحجز اجتماعًا، أو رابط موظفين، أو عميل يأخذ رقمًا. رابطها أو رمزها هو الإثبات الوحيد. فعّل هذا لاشتراط أن تأتي أيضًا من شبكاتك، فلا يمكن استخدام رابط مسرّب من الإنترنت. لا يتأثر الدخول إلى لوحة التحكم أبدًا.',
  'lanfence.enabled': 'قبول هذه الطلبات من الشبكات أدناه فقط',
  'lanfence.networks': 'الشبكات',
  'lanfence.networks_hint': 'واحدة في كل سطر: عنوان أو نطاق مثل 192.168.1.0/24 أو fd00::/8. تشمل كلمة private كل النطاقات الخاصة (10.x و172.16-31.x و192.168.x وعناوين IPv6 المحلية). على خادم مستضاف، اكتب العنوان العام الذي يتصل به موقعك بالإنترنت.',
  'lanfence.scope.screens_hint': 'إشارات المشغّلات الشرطية عبر HTTP وUDP إلى الخادم، والحجز من شاشات الغرف.',
  'lanfence.scope.automation': 'روابط الأتمتة الواردة',
  'lanfence.scope.automation_hint': 'عناوين الأتمتة التي تستدعيها الأنظمة الأخرى.',
  'lanfence.scope.staff': 'روابط الموظفين',
  'lanfence.scope.staff_hint': 'صفحات الموظفين للرقم الحالي والاستلام من السيارة.',
  'lanfence.scope.visitors': 'صفحات الزوار',
  'lanfence.scope.visitors_hint': 'أخذ رقم، وتسجيل الوصول للاستلام، ونموذج طلب المحتوى، وضيوف مشاركة الشاشة. يُرفض الزوار على بيانات الهاتف عند تفعيل هذا.',
  'lanfence.instance_on': 'حدد مسؤول الخادم أيضًا شبكات موثوقة لهذا الخادم. يجب أن يستوفي الطلب الشرطين.',
  'lanfence.no_proxies': 'لا يثق هذا الخادم بأي وكيل. يُرفض الطلب الذي يصل عبر وكيل أو نفق (مثل Cloudflare أو وكيل عكسي) ما دام هذا مفعّلًا، حتى يضيف مسؤول الخادم ذلك الوكيل.',
  'lanfence.save': 'حفظ الشبكات الموثوقة',
  'lanfence.saved': 'تم حفظ الشبكات الموثوقة',
  'lanfence.save_failed': 'تعذّر حفظ الشبكات الموثوقة.',

  // ---- led ----
  'led.section_title': 'إعدادات LED',
  'led.section_tip': 'السطوع والطاقة والتوصيل لشاشة LED هذه. تلتقط التغييرات عند تحديثها التالي.',
  'led.size': 'الحجم (عدد مصابيح LED)',
  'led.size_hint': 'الأعمدة × الصفوف للجدار كله بكل لوحاته ({max} كحد أقصى). تلتقطه الشاشة عند تحديثها التالي.',
  'led.brightness': 'السطوع',
  'led.power_limit': 'حد التيار (أمبير)',
  'led.power_limit_hint': 'ما يستطيع مزوّد طاقة LED توفيره. تُخفَّف الإطارات الساطعة بالقدر الكافي للبقاء دونه. 0 = بلا حد.',
  'led.auto_protect': 'الحماية من هبوط الجهد',
  'led.auto_protect_on': 'خفض الحد تلقائيًا',
  'led.auto_protect_hint': 'إذا أعادت الشاشة التشغيل بسبب هبوط الجهد، تخفض حدها نحو 15% وتتذكره.',
  'led.color_order': 'ترتيب الألوان',
  'led.wiring': 'التوصيل',
  'led.wiring_serpentine': 'متعرج',
  'led.wiring_progressive': 'متتابع (كل الخطوط في الاتجاه نفسه)',
  'led.axis': 'اتجاه الخطوط',
  'led.axis_horizontal': 'أفقي (صفوف)',
  'led.axis_vertical': 'عمودي (أعمدة)',
  'led.origin': 'أول مصباح',
  'led.origin_top_left': 'أعلى اليسار',
  'led.origin_top_right': 'أعلى اليمين',
  'led.origin_bottom_left': 'أسفل اليسار',
  'led.origin_bottom_right': 'أسفل اليمين',
  'led.saved': 'تم حفظ إعدادات LED. تطبّقها الشاشة عند تحديثها التالي.',
  'led.save_failed': 'تعذّر حفظ إعدادات LED: {error}',
  'led.state_none': 'لم تُبلغ الشاشة عن حالة LED بعد. يحتاج ذلك إلى برنامج ثابت يدعم إعدادات LED عن بُعد.',
  'led.state_line': 'تُبلغ الشاشة: الحد {limit}، آخر إطار نحو {est}، مرات هبوط الجهد {brownouts}',
  'led.state_learned': 'خفضت حدها إلى {limit} بعد هبوط الجهد.',
  'led.last_reset': 'آخر إعادة تشغيل: {reason}',
  'led.reset_learned': 'نسيان الحد المكتسب',

  // ---- live_video ----
  'live_video.explain': 'اسمح للمشرفين بمشاهدة بث WebRTC مباشر للشاشة من تبويب "المعروض الآن" بدلًا من لقطات دورية. يحتاج إلى خدمة go2rtc مضبوطة على الخادم وتفعيل الفيديو المباشر لكل شاشة. تستمر الشاشات التي لا تستطيع البث في استخدام اللقطات.',
  'live_video.toggle': 'تفعيل الفيديو المباشر لمساحة العمل هذه',
  'live_video.on_effects': 'تعرض الشاشات المفعّل فيها الفيديو المباشر بثًا مباشرًا عندما يبث المشغّل. لا يُسجَّل شيء، والبث مباشر بين الطرفين عبر الخدمة.',
  'live_video.enabled_toast': 'تم تفعيل الفيديو المباشر لمساحة العمل هذه',
  'live_video.disabled_toast': 'تم إيقاف الفيديو المباشر لمساحة العمل هذه',
  'live_video.save_failed': 'تعذّر تحديث إعداد الفيديو المباشر',

  // ---- migrate ----
  'migrate.title': 'الانتقال إلى ScreenTinker',
  'migrate.subtitle': 'انقل وسائطك وقوائمك وتخطيطاتك وجداولك وشاشاتك من نظام لافتات آخر.',
  'migrate.read_only': 'لديك وصول للعرض فقط إلى مساحة العمل هذه، فلا يمكنك الاستيراد إليها.',
  'migrate.q_pick': 'من أي نظام تنتقل؟',
  'migrate.pick_help': 'اختر نظامك الحالي. إذا لم يكن في القائمة فاختر "مجلد وسائط (zip)".',
  'migrate.mode.api': 'الاتصال بمفتاح API',
  'migrate.mode.file': 'رفع ملف',
  'migrate.mode.none': 'غير ممكن عبر واجهته',
  'migrate.docs': 'الوثائق الرسمية:',
  'migrate.use_zip': 'استخدام استيراد zip بدلًا من ذلك',
  'migrate.q_connect': 'الاتصال بـ {vendor}',
  'migrate.file': 'ملف التصدير (‎.zip)',
  'migrate.scan': 'الاطلاع على المحتوى',
  'migrate.self_hosted_note': 'يجب أن يتمكن خادم ScreenTinker هذا من الوصول إلى خادمك. تُحظر عناوين الشبكات الخاصة ما لم يسمح بها مسؤول.',
  'migrate.key_note': 'يُستخدم المفتاح لهذا الاستيراد فقط. يُحفظ مشفّرًا بضع ساعات على الأكثر ويُحذف عند انتهاء الاستيراد. يكفي إذن القراءة.',
  'migrate.timezone_help': 'تُستخدم لأوقات الجداول عندما لا يحدد المصدر المنطقة الزمنية للشاشة.',
  'migrate.field.url': 'عنوان الخادم',

  // ---- mixer ----
  'mixer.stream_url': 'عنوان الخادم',

  // ---- migrate ----
  'migrate.field.api_key': 'رمز API ‏(label:token)',
  'migrate.how.xibo': 'في Xibo افتح Administration ثم Applications، وأضف تطبيقًا مع تحديد "Client Credentials". انسخ Client ID وClient Secret. أدخل عنوان CMS (الذي تسجّل الدخول منه)، مثل https://cms.example.com.',
  'migrate.how.yodeck': 'في Yodeck افتح Account Settings ثم Advanced Settings ثم API Tokens، وأنشئ رمزًا (خطة Premium أو Enterprise). الصقه بصيغة label:token. لا يتيح Yodeck الصور والمستندات الأصلية عبر واجهته، لذا تُذكر في قائمة لتضيفها باستيراد zip. تُنقل الفيديوهات بالنسخة التي يعرضها Yodeck.',
  'migrate.how.optisigns': 'لدى OptiSigns واجهة API، لكن وثائقها لا تذكر طريقة لتنزيل ملفاتك، فستصل القوائم فارغة. نزّل ملفاتك من OptiSigns واستخدم استيراد zip: مجلد لكل قائمة تشغيل، أو ملف playlists.csv.',
  'migrate.how.screencloud': 'في ScreenCloud Studio افتح Account Settings ثم تبويب Developer، وأنشئ رمزًا بأذونات القراءة. اختر المنطقة الظاهرة هناك (EU أو US). يضع ScreenCloud قواعد الوقت على عناصر القنوات المفردة، فتُذكر في قائمة ولا تُستورد.',
  'migrate.how.anthias': 'أدخل عنوان جهاز Anthias، مثل http://192.168.1.20. إذا فعّلت المصادقة فأدخل اسم المستخدم وكلمة المرور. يُستورد كل جهاز كشاشة واحدة بقائمة تشغيل واحدة.',
  'migrate.how.screenly': 'في Screenly افتح Settings ثم Security ثم Tokens وأضف رمزًا. تُنقل القوائم والتسميات والشاشات، وتصبح قواعد الأيام والأوقات البسيطة جداول.',
  'migrate.how.generic_zip': 'ارفع ملف zip لوسائطك. يصبح كل مجلد قائمة تشغيل. يمكنك إضافة playlists.csv (الأعمدة: playlist, file, duration, order) وscreens.csv (الأعمدة: name, group, playlist).',
  'migrate.scanning': 'جارٍ قراءة المحتوى. تستغرق الحسابات الكبيرة بضع دقائق.',
  'migrate.found': 'هذا ما عُثر عليه. اختر ما تريد نقله.',
  'migrate.kind.media': 'ملفات وسائط',
  'migrate.kind.playlists': 'قوائم تشغيل',
  'migrate.kind.layouts': 'تخطيطات',
  'migrate.kind.schedules': 'جداول',
  'migrate.kind.groups': 'مجموعات',
  'migrate.screens_note': 'تصل الشاشات كعناصر مؤقتة بأسمائها ومجموعاتها دون إقران: أقرن كل شاشة فعلية بعنصرها عندما تكون جاهزًا.',
  'migrate.unmapped_one': 'أمر واحد لا يمكن نقله (السبب)',
  'migrate.unmapped_other': 'أمور لا يمكن نقلها: {n} (السبب)',
  'migrate.folder': 'وضع الوسائط في',
  'migrate.folder_new': 'مجلد جديد "مستورد من {vendor}"',
  'migrate.folder_root': 'المستوى الأعلى للمكتبة',
  'migrate.publish': 'نشر القوائم المستوردة (حيث تلزم المراجعة، تنتظرها بدلًا من ذلك)',
  'migrate.idempotent_note': 'إعادة الاستيراد لا تنشئ نسخًا مكررة أبدًا: يُعاد استخدام ما سبق نقله.',
  'migrate.queued': 'بانتظار انتهاء استيراد آخر...',
  'migrate.progress': 'اكتمل {done} من {total}، وتعذّر استيراد {failed}',
  'migrate.leave_ok': 'يمكنك مغادرة هذه الصفحة. يستمر الاستيراد ويمكنك العودة إليه هنا.',
  'migrate.phase.connecting': 'جارٍ الاتصال...',

  // ---- mixer ----
  'mixer.guest_state.connecting': 'جارٍ الاتصال...',

  // ---- migrate ----
  'migrate.phase.media': 'جارٍ نسخ الوسائط...',
  'migrate.phase.groups': 'جارٍ إنشاء المجموعات...',
  'migrate.phase.layouts': 'جارٍ إنشاء التخطيطات...',
  'migrate.phase.playlists': 'جارٍ إنشاء قوائم التشغيل...',
  'migrate.phase.screens': 'جارٍ إنشاء عناصر الشاشات المؤقتة...',
  'migrate.phase.schedules': 'جارٍ إنشاء الجداول...',
  'migrate.status.scanning': 'جارٍ القراءة',
  'migrate.reused': 'موجود مسبقًا',
  'migrate.unpublished_one': 'لم تُنشر قائمة تشغيل واحدة (تحتاج إلى مراجعة أولًا).',
  'migrate.unpublished_other': 'لم تُنشر {n} قائمة تشغيل (تحتاج إلى مراجعة أولًا).',
  'migrate.unpublished_two': 'لم تُنشر قائمتا تشغيل (تحتاجان إلى مراجعة أولًا).',
  'migrate.unpublished_few': 'لم تُنشر {n} قوائم تشغيل (تحتاج إلى مراجعة أولًا).',
  'migrate.failed_items_one': 'تعذّر استيراد عنصر واحد',
  'migrate.failed_items_other': 'تعذّر استيراد {n} عنصر',
  'migrate.failed_items_two': 'تعذّر استيراد عنصرين',
  'migrate.failed_items_few': 'تعذّر استيراد {n} عناصر',
  'migrate.failed_items_many': 'تعذّر استيراد {n} عنصرًا',
  'migrate.lossy_items_one': 'تغيير واحد أثناء النقل',
  'migrate.lossy_items_other': '{n} تغيير أثناء النقل',
  'migrate.lossy_items_two': 'تغييران أثناء النقل',
  'migrate.lossy_items_few': '{n} تغييرات أثناء النقل',
  'migrate.lossy_items_many': '{n} تغييرًا أثناء النقل',
  'migrate.next': 'التالي:',
  'migrate.go_content': 'الاطلاع على الوسائط',
  'migrate.go_playlists': 'مراجعة قوائم التشغيل',
  'migrate.go_schedule': 'مراجعة الجدول',
  'migrate.resume_key': 'أدخل المفتاح من جديد للمتابعة. لا يُحتفظ به بعد انتهاء الاستيراد.',
  'migrate.reupload': 'أُزيل الملف المرفوع. ابدأ من جديد وارفعه مرة أخرى، ولن يتكرر ما سبق استيراده.',
  'migrate.start_over': 'بدء استيراد آخر',
  'migrate.ph_title': 'شاشات بانتظار الإقران',
  'migrate.ph_help': 'ثبّت مشغّل ScreenTinker على كل شاشة، ثم اضغط على "إقران" واكتب الرمز الذي تعرضه. تنضم إلى مجموعاتها وتعرض ما كانت تعرضه.',
  'migrate.ph_code': 'اكتب رمز الإقران الظاهر على الشاشة التي ستصبح "{name}"',
  'migrate.ph_paired': 'تم الإقران باسم {name}',
  'migrate.ph_paired_partly': 'تم الإقران، لكن فشلت خطوة واحدة: {problem}',
  'migrate.ph_all_done': 'تم إقران كل الشاشات المستوردة.',
  'migrate.guide.title': 'هل تنتقل من تطبيق لافتات آخر؟',
  'migrate.guide.intro': 'انقل وسائطك وقوائمك وجداولك وشاشاتك معك، أو ابدأ من الصفر.',
  'migrate.guide.fresh': 'لا، البدء من الصفر',
  'migrate.guide.fresh_desc': 'إعداد أول شاشة الآن',
  'migrate.guide.skip': 'تخطي الاستيراد',
  'migrate.guide.carry_on': 'متابعة الإعداد',
  'migrate.guide.screens_later': 'شاشاتك القديمة بانتظار الإقران في المحتوى، إضافة محتوى، من نظام لافتات آخر.',
  'migrate.simple.offer': 'هل تنتقل من تطبيق لافتات آخر؟',
  'migrate.simple.offer_link': 'الاستيراد من تطبيق آخر',
  'migrate.simple.help_title': 'الاستيراد من تطبيق آخر',
  'migrate.simple.help_body': 'انقل وسائطك وقوائمك وجداولك وشاشاتك من Xibo أو Yodeck أو ScreenCloud أو Screenly أو Anthias أو من مجلد ملفات.',

  // ---- mixer ----
  'mixer.title': 'المازج',
  'mixer.section.desk': 'المازج',
  'mixer.subtitle': 'اختر مصدرًا، ثم الشاشات، ثم اعرضه على الهواء',
  'mixer.program': 'على الهواء',
  'mixer.take': 'عرض على الهواء',
  'mixer.outputs': 'المخارج',
  'mixer.graphics': 'الرسومات',
  'mixer.section.graphics': 'الرسومات',
  'mixer.nothing_selected': 'لم يُحدد شيء',
  'mixer.pick_source': 'اضغط على مصدر لمعاينته',
  'mixer.pick_output': 'حدد الشاشات التي تريد الإرسال إليها',
  'mixer.to_n_screens': 'إلى الشاشات ({n})',
  'mixer.n_items': 'العناصر: {n}',
  'mixer.no_playlist': 'بلا قائمة تشغيل',
  'mixer.no_sources': 'لا توجد قوائم تشغيل فيها محتوى بعد. أنشئ واحدة من "قوائم التشغيل" لتظهر هنا كمصدر.',
  'mixer.no_screens': 'لا توجد شاشات بعد. أضف واحدة من "الشاشات" لتظهر هنا كمخرج.',
  'mixer.gfx_line1': 'السطر 1',
  'mixer.gfx_line1_ph': 'اسم أو عنوان أو نص الشريط أو وقت العد التنازلي',
  'mixer.gfx_line2': 'السطر 2',
  'mixer.gfx_line2_ph': 'منصب أو عنوان فرعي أو وسم الشريط',
  'mixer.gfx.lower-third': 'شريط الاسم',
  'mixer.gfx.lower-third.sub': 'الاسم والمنصب',
  'mixer.gfx.crawl': 'شريط متحرك',
  'mixer.gfx.crawl.sub': 'نص متحرك أسفل الشاشة',
  'mixer.gfx.bug': 'شارة الزاوية',
  'mixer.gfx.bug.sub': 'تسمية في الزاوية',
  'mixer.gfx.title': 'بطاقة عنوان',
  'mixer.gfx.countdown.sub': 'السطر 1: ‏5:00 أو عدد الدقائق',
  'mixer.gfx.comment.sub': 'من قال، وماذا قال',
  'mixer.gfx_need_time': 'يحتاج العد التنازلي إلى وقت في السطر 1، مثل 5:00 أو 10 لعشر دقائق.',
  'mixer.gfx_clear': 'مسح الرسومات',
  'mixer.gfx_need_text': 'اكتب نص الرسم أولًا.',
  'mixer.gfx_note': 'تظهر الرسومات فوق ما تعرضه الشاشات المحددة وتبقى حتى تُمسح. المفاتيح: من 1 إلى 9 لاختيار مصدر، وEnter للعرض على الهواء، وEsc لمسح الرسومات.',
  'mixer.toast.taken': '‏{name} على الهواء (الشاشات: {n}).',
  'mixer.toast.taken_skipped': '‏{name} على الهواء (الشاشات: {n}، وتم تخطي {skipped}).',
  'mixer.toast.gfx_on': 'الرسم ظاهر على الشاشات ({n}).',
  'mixer.toast.gfx_partial': 'الرسم ظاهر على الشاشات ({ok})، وتعذّر على {failed}.',
  'mixer.toast.gfx_off': 'تم مسح الرسومات.',
  'mixer.section.cameras': 'الكاميرات',
  'mixer.cameras': 'الكاميرات',
  'mixer.section.streams': 'البث',
  'mixer.tx.fade': 'تلاشٍ',
  'mixer.tx.flash': 'وميض',
  'mixer.tx.wipe': 'مسح',
  'mixer.tx_rate': 'السرعة',
  'mixer.scenes': 'المشاهد',
  'mixer.scene_save': 'حفظ كمشهد',
  'mixer.scene_save_do': 'حفظ المشهد',
  'mixer.scene_name': 'اسم المشهد',
  'mixer.scene_name_ph': 'مقابلة، لقطة واسعة',
  'mixer.scene_source': 'المصدر (من المعاينة)',
  'mixer.scene_graphic': 'رسم (يستخدم النص أدناه)',
  'mixer.scene_no_graphic': 'بلا رسم',
  'mixer.scene_camera': 'وتحريك {camera} إلى "{preset}"',
  'mixer.scene_n_cameras': 'مواضع الكاميرات: {n}',
  'mixer.scene_none': 'لا توجد مشاهد بعد. اضبط المعاينة ورسمًا وموضع كاميرا، ثم احفظها كمشهد تستدعيه بضغطة واحدة.',
  'mixer.scene_cued': 'المشهد: {name}',
  'mixer.scene_delete': 'حذف المشهد {name}',
  'mixer.toast.scene_saved': 'تم حفظ المشهد "{name}".',
  'mixer.toast.cam_failed': 'لم تتحرك إحدى الكاميرات: {error}',
  'mixer.cam_none': 'لا توجد كاميرات قابلة للتوجيه بعد. أضف كاميرا ONVIF من المحتوى لتظهر هنا.',
  'mixer.cam_pick': 'اختر كاميرا لتوجيهها.',
  'mixer.cam_zoom_in': 'تكبير',

  // ---- onvif ----
  'onvif.ptz_zoom_in': 'تكبير',

  // ---- mixer ----
  'mixer.cam_zoom_out': 'تصغير',

  // ---- onvif ----
  'onvif.ptz_zoom_out': 'تصغير',

  // ---- mixer ----
  'mixer.cam_speed': 'السرعة',
  'mixer.cam_presets': 'المواضع المحفوظة',

  // ---- onvif ----
  'onvif.ptz_presets': 'المواضع المحفوظة',

  // ---- mixer ----
  'mixer.cam_no_presets': 'لا توجد لهذه الكاميرا مواضع محفوظة.',
  'mixer.audio_none': 'حدد الشاشات لضبط مستوى صوتها. تظهر مخارج البث هنا مع متحكم بالمستوى ومؤشر للصوت.',
  'mixer.audio_level_of': 'مستوى {name}',
  'mixer.audio_bed': 'خلفية صوتية',
  'mixer.audio_silence': 'صمت',
  'mixer.audio_note': 'كل بث مزيج من صوت البرنامج نفسه، وخلفية صوتية (ملف من المحتوى)، وميكروفون الجهاز المفتوحة عليه هذه الصفحة، ومدخل صوت (بطاقة صوت على هذا الخادم)، ومصدرين من الشبكة، تجتمع كلها في المخرج الرئيسي. كل عناصر التحكم فورية. تأخذ الشاشة مستوى صوتها عند ترك متحكمها.',
  'mixer.audio_note_no_programme': 'يحتاج صوت البرنامج نفسه إلى PulseAudio على هذا الخادم، ولم يُعثر عليه، لذا متحكمه متوقف. تعمل الخلفية ومدخل الصوت والمخرج الرئيسي دونه.',
  'mixer.audio_line': 'مدخل الصوت',
  'mixer.strip.programme': 'البرنامج',
  'mixer.strip.bed': 'الخلفية',
  'mixer.strip.line': 'المدخل',
  'mixer.strip.master': 'الرئيسي',
  'mixer.strip.net': 'الشبكة 1',
  'mixer.strip.net2': 'الشبكة 2',
  'mixer.audio_eq': 'المعادل والمؤثرات',
  'mixer.audio_flat': 'إعادة للوضع المحايد',
  'mixer.audio_connected': 'متصل',

  // ---- noc ----
  'noc.state.connected': 'متصل',

  // ---- mixer ----
  'mixer.audio_limiting': 'المحدِّد ‎-{db} dB',
  'mixer.audio_proc_of': '{strip}: المعالجة',
  'mixer.audio_hpf': 'مرشّح الترددات المنخفضة (يزيل الدوي دون 80 هرتز)',
  'mixer.audio_eq_low': 'منخفض',
  'mixer.audio_eq_mid': 'متوسط مرتفع',
  'mixer.audio_eq_high': 'مرتفع',
  'mixer.audio_gate': 'بوابة الضجيج',
  'mixer.audio_comp': 'الضاغط',
  'mixer.audio_reverb': 'إرسال إلى الصدى',
  'mixer.audio_denoise': 'إزالة الضجيج',
  'mixer.audio_noise_auto': 'بصمة الضجيج: تلقائية',
  'mixer.audio_noise_learned': 'بصمة الضجيج: محفوظة',
  'mixer.audio_noise_learn': 'تعلّم الضجيج',
  'mixer.audio_noise_learning': 'جارٍ الاستماع...',
  'mixer.audio_noise_forget': 'نسيان',
  'mixer.audio_noise_learn_tip': 'أثناء البث ودون أن يتحدث أحد: يستمع إلى هذا المدخل ثانية ونصفًا ويحفظ ما يسمعه كضجيج يجب إزالته.',
  'mixer.audio_room': 'طول الصدى',
  'mixer.audio_proc_note': 'حسب ترتيب الإشارة: ضبط الدخل والقطبية، ثم إزالة الضجيج (تطرح الضجيج الثابت تحت الإشارة وتضيف 23 مللي ثانية، تعلّم بصمة للموسيقى)، ثم مرشّحا الترددات المنخفضة والعالية، ثم نطاقات المعادل الأربعة، ثم البوابة، ثم الضاغط (بمتحكم واحد أو يدويًا)، ثم مخفّف حرف السين، ثم الكورس، ثم المستوى والتوزيع، ثم الإرسال إلى الصدى والتأخير. "الخفض عند الكلام" يخفض هذه القناة أثناء حديث ميكروفون أو مدخل أو قناة أو مصدر شبكة: اضبطه للخلفية أو البرنامج.',
  'mixer.audio_proc_master_note': 'المخرج الرئيسي: معادل وضاغط للمزيج كله، ثم المحدِّد الذي يمنع تشوّه الصوت. يُضبط الصدى والتأخير هنا، وتغذيهما إرسالات كل قناة.',
  'mixer.streams': 'مخارج البث',
  'mixer.stream_add': 'إضافة وجهة',
  'mixer.stream_none': 'لا توجد وجهات بث بعد. أضف واحدة، واعرض مصدرًا عليها، ثم ابدأ البث.',
  'mixer.stream_no_source': 'اعرض مصدرًا على هذا البث',
  'mixer.stream_name_ph': 'القناة الرئيسية',
  'mixer.stream_to': 'البث إلى',
  'mixer.stream_key': 'مفتاح البث',
  'mixer.stream_size': 'الصورة',
  'mixer.stream_save': 'حفظ الوجهة',
  'mixer.stream_go': 'بدء البث',
  'mixer.standby': 'استعداد',
  'mixer.stream_state.standby': 'استعداد',
  'mixer.guests': 'الضيوف',
  'mixer.guest_invite': 'دعوة ضيوف',
  'mixer.guest_copy': 'نسخ رابط الدعوة',
  'mixer.guest_close': 'إغلاق غرفة الانتظار',
  'mixer.guest_close_sure': 'هل تريد إغلاقها وإخراج الجميع؟',
  'mixer.guest_close_warn': 'اضغط مرة أخرى خلال بضع ثوانٍ لإغلاق غرفة الانتظار. يُقطع اتصال كل من فيها ويتوقف الرابط عن العمل.',
  'mixer.guest_link': 'رابط الدعوة',
  'mixer.guest_need_standby': 'هذا البث متوقف. يمكنك رؤية الضيوف وسماعهم هنا، لكن لا يمكن عرضهم على الهواء حتى يكون في وضع الاستعداد (لا يُرسل شيء) أو مباشرًا.',
  'mixer.guest_state.waiting': 'جارٍ الاتصال بهذه الصفحة...',
  'mixer.guest_none': 'لم يدخل أحد بعد. أرسل الرابط إلى ضيوفك.',
  'mixer.guest_state.connected': 'متصل',
  'mixer.guest_on_air': 'على الهواء',
  'mixer.guest_put_on': 'عرض على الهواء',
  'mixer.guest_off': 'إخراج من الهواء',
  'mixer.guest_not_connected': 'هذا الضيف غير متصل بالبث بعد.',
  'mixer.guest_listen': 'استماع',
  'mixer.guest_talking': 'أنت تتحدث',
  'mixer.guest_talk_tip': 'تحدّث إلى هذا الضيف من ميكروفون هذا الجهاز. يسمعك وحده ولا يخرج صوتك على الهواء. اضغط مرة أخرى للإيقاف.',
  'mixer.guest_level_tip': 'مستوى صوت هذا الضيف في البث. لكل ضيف مستواه، وما زالت قناة "البرنامج" تضبطهم جميعًا معًا.',
  'mixer.guest_level_for': 'مستوى صوت {name} في البث',
  'mixer.guest_cut': 'إزالة الخلفية',
  'mixer.guest_cut_on': 'إزالة الخلفية: مفعّلة',
  'mixer.guest_cut_tip': 'إظهار هذا الضيف دون خلفيته. يحتاج إلى خلفية خضراء: يفعّل الضيف "إزالة خلفيتي" في صفحته، أو يقف أمام شاشة خضراء حقيقية.',
  'mixer.guest_cut_tip_green': 'يرسل هذا الضيف صورته بلا خلفية. تعرضه "إزالة الخلفية" وحده فوق البرنامج.',
  'mixer.screen_shows_stream': 'تعرض البث: {name}',
  'mixer.release_screens': 'تحرير الشاشات ({n})',
  'mixer.strip.pads': 'أزرار الأصوات',
  'mixer.pads': 'أزرار الأصوات',
  'mixer.strip.guest': 'ضيف',
  'mixer.guest_backstage': 'خلف الكواليس',
  'mixer.guest_hear': 'يسمع البرنامج',
  'mixer.guest_hear_tip': 'يسمع الضيف البرنامج في أذنه دون صوته هو. أوقفه لضيف يستخدم مكبرات صوت تُحدث صدى.',
  'mixer.guest_default': 'استخدام للضيوف الجدد',
  'mixer.guest_default_tip': 'يبدأ كل ضيف يدخل من الآن فصاعدًا بهذه المعالجة.',
  'mixer.audio_proc_guest_note': 'قناة هذا الضيف. تبقى ما دام هنا، ويحتفظ بها "استخدام للضيوف الجدد" لمن بعده.',
  'mixer.pads_edit': 'إعداد الأزرار',
  'mixer.pads_stop': 'إيقاف كل الأصوات',
  'mixer.pads_off': 'ضع البث في وضع الاستعداد أو ابدأه لتشغيلها.',
  'mixer.pads_none': 'لا توجد أزرار بعد. أعدّها لتشغيل فاصل موسيقي أو مؤثر أو تصفيق بضغطة واحدة.',
  'mixer.pad_n': 'الزر {n}',
  'mixer.pad_label': 'الاسم على الزر',
  'mixer.pad_level': 'مستوى الزر',
  'mixer.screens_sound': 'الصوت على الشاشات',
  'mixer.screens_sound_tip': 'تشغّل الشاشات التي تعرض هذا البث مزيجه الصوتي أيضًا. تسودّ الشاشات التي تعرضه بالفعل لحظة ريثما يُرسل إليها من جديد.',
  'mixer.toast.guest_default': 'يبدأ الضيوف الجدد بهذه المعالجة.',
  'mixer.toast.screens_sound_on': 'تحصل الشاشات التي تعرض هذا البث على صوته الآن.',
  'mixer.toast.screens_sound_off': 'تعرض الشاشات التي تعرض هذا البث الصورة فقط الآن.',
  'mixer.guest_person_ph': 'الاسم',
  'mixer.guest_person_name': 'اسم الشخص المدعو',
  'mixer.guest_person_add': 'دعوة شخص',
  'mixer.guest_person_here': 'هنا',

  // ---- noc ----
  'noc.attached_here': 'هنا',

  // ---- mixer ----
  'mixer.guest_person_waiting': 'لم يدخل بعد',
  'mixer.guest_person_cancel': 'إلغاء الرابط',
  'mixer.guest_remove_personal_tip': 'يُخرجه وينهي رابطه: لا يمكنه العودة به.',
  'mixer.guest_remove_room_tip': 'يُخرجه. دخل برابط الغرفة فيمكنه العودة به: أغلق الغرفة أو استخدم روابط شخصية لمنع شخص.',
  'mixer.toast.guest_person_copied': 'تم نسخ رابط لـ {name}. لا يدخل به إلا شخص واحد في كل مرة.',
  'mixer.toast.guest_person_ready': 'رابط {name} جاهز في القائمة.',
  'mixer.toast.on_screens': 'تعرض الشاشات ({n}) الآن صورة {name} مع الضيوف والرسومات.',
  'mixer.toast.on_screens_skipped': 'تعرض الشاشات ({n}) البث. لا يظهر على: {why}.',
  'mixer.toast.on_screens_waiting': 'تعرض الشاشات ({n}) البث. تحصل عليه هذه حالما تستطيع: {why}.',
  'mixer.screen_skip.offline': 'غير متصلة الآن: ستعرض البث عند عودتها',
  'mixer.screen_skip.unsupported': 'لا يستطيع مشغّلها عرض صورة مباشرة',
  'mixer.screen_skip.busy': 'يُشارَك إليها شيء آخر: ستعرض البث بعده',
  'mixer.screen_skip.emergency': 'يظهر عليها تنبيه طوارئ',
  'mixer.screen_skip.disabled': 'مشاركة الشاشة متوقفة على هذا الخادم',
  'mixer.screen_skip.workspace_disabled': 'مشاركة الشاشة متوقفة في مساحة العمل هذه',
  'mixer.screen_skip.not_found': 'غير موجودة',
  'mixer.screen_skip.single_presenter': 'تعرض مشاركة واحدة في كل مرة',
  'mixer.on_screens_go': 'عرض {name} على الشاشات ({n})',
  'mixer.on_screens_tip': 'يضع صورة هذا البث برسوماته وضيوفه على الشاشات المحددة فوق ما تعرضه. حرّرها من سطر البث.',
  'mixer.on_screens_need': 'ضع البث في وضع الاستعداد أو ابدأه لعرضه مع ضيوفه على الشاشات المحددة.',
  'mixer.guest_link.connecting': 'الصورة المباشرة إلى هذه الصفحة: جارٍ الاتصال...',
  'mixer.guest_link.waiting': 'الصورة المباشرة إلى هذه الصفحة: بانتظار متصفح الضيف.',
  'mixer.guest_link.failed': 'تعذّر الاتصال المباشر بالضيف (تستمر المحاولة). يحتاج الاستماع والتحدث إلى هذا الاتصال، ولا يحتاجه البث.',
  'mixer.guest_link.failed_no_relay': 'تعذّر الاتصال المباشر بالضيف، ولم يُعرض على هذا المتصفح خادم ترحيل. يحتاج الاستماع والتحدث إلى هذا الاتصال، ولا يحتاجه البث.',
  'mixer.guest_link.blocked': 'يخفي هذا المتصفح عناوين شبكته (VPN أو إعداد خصوصية يمنع WebRTC)، فلا يستطيع عرض الضيوف مباشرة أو التحدث إليهم. لا يتأثر البث.',
  'mixer.guest_link.no_webrtc': 'لا يدعم هذا المتصفح WebRTC، فلا يستطيع عرض الضيوف مباشرة أو التحدث إليهم.',
  'mixer.toast.screens_released': 'تم تحرير الشاشات ({n})، وعادت كل منها إلى محتواها.',
  'mixer.guest_merge': 'دمج',
  'mixer.guest_merged': 'مدموج',
  'mixer.guest_merge_tip': 'محادثة واحدة: يسمعك كل ضيوف هذا البث ويسمعون بعضهم وتسمعهم جميعًا. لا يخرج شيء منها على الهواء. اضغط مرة أخرى للفصل.',
  'mixer.guest_talk_mic': 'لم يسمح المتصفح باستخدام ميكروفون هذا الجهاز، فلا يوجد ما تتحدث به.',
  'mixer.guest_talk_none': 'هذا الضيف غير متصل بهذه الصفحة، فلا يوجد خط للتحدث.',
  'mixer.guest_listening': 'أنت تستمع',
  'mixer.guest_listen_tip': 'استمع إلى هذا الضيف على هذا الجهاز فقط. لا يضعه ذلك على الهواء.',
  'mixer.guest_layout.pip': 'الزاوية',
  'mixer.guest_layout.side': 'الجانب',
  'mixer.guest_note': 'يفتح الضيف الرابط ويسمح باستخدام الكاميرا والميكروفون وينتظر خلف الكواليس: تراه هنا مباشرة ولا يراه الجمهور. ضعه على الهواء ليظهر ويُسمع في البث. لكل ضيف قناة خاصة في وحدة الصوت. يرسل "تحدث" صوتك إلى ضيف واحد فقط، ويضعك "دمج" مع كل الضيوف في محادثة واحدة، ولا يخرج أي منهما على الهواء. عند تفعيل "يسمع البرنامج" يسمعه الضيف دون صوته هو.',
  'mixer.toast.guest_link_ready': 'رابط الدعوة جاهز أدناه.',
  'mixer.strip.mic': 'ميكروفون الجهاز',
  'mixer.strip.channel': 'القناة {n}',
  'mixer.sect_eq': 'المعادل',
  'mixer.sect_dyn': 'ديناميكية الصوت',
  'mixer.sect_fx': 'المؤثرات',
  'mixer.sect_fx_returns': 'المؤثرات (لكل قناة ترسل إليها)',
  'mixer.trim': 'ضبط الدخل',
  'mixer.pan': 'التوزيع',
  'mixer.pan_c': 'الوسط',
  'mixer.invert': 'عكس القطبية',
  'mixer.audio_hpf_on': 'مرشّح الترددات المنخفضة',
  'mixer.lpf': 'مرشّح الترددات العالية',
  'mixer.at_freq': 'عند',
  'mixer.width': 'العرض',
  'mixer.audio_eq_lomid': 'متوسط منخفض',
  'mixer.cmp_manual': 'ضبط الضاغط يدويًا',
  'mixer.cmp_thr': 'العتبة',
  'mixer.cmp_ratio': 'النسبة',
  'mixer.cmp_att': 'زمن الاستجابة',
  'mixer.cmp_rel': 'زمن التحرير',
  'mixer.cmp_gain': 'تعويض المستوى',
  'mixer.deess': 'مخفّف حرف السين',
  'mixer.duck': 'الخفض عند الكلام',
  'mixer.delay_send': 'إرسال إلى التأخير',
  'mixer.delay_time': 'زمن التأخير',
  'mixer.delay_fb': 'تكرارات التأخير',
  'mixer.chorus': 'كورس',
  'mixer.mic_device': 'أي مدخل على هذا الجهاز',
  'mixer.mic_default': 'الميكروفون الافتراضي',
  'mixer.console': 'وحدة الصوت على هذا الخادم',
  'mixer.console_channels': 'القنوات',
  'mixer.console_none': 'لا يوجد مدخل صوت موصول بهذا الخادم.',
  'mixer.mic_start': 'استخدام ميكروفون هذا الجهاز',
  'mixer.mic_stop': 'إيقاف الميكروفون',
  'mixer.mic_denied': 'لم يسمح المتصفح بالميكروفون. اسمح به لهذا الموقع (القفل في شريط العنوان) وحاول من جديد.',
  'mixer.mic_unsupported': 'لا يستطيع هذا المتصفح إرسال صوت الميكروفون. استخدم إصدارًا حديثًا من Chrome أو Edge أو Firefox عبر https.',
  'mixer.toast.mic_on': 'الميكروفون مفتوح في هذا البث. متحكمه في قناة "ميكروفون الجهاز".',
  'mixer.meters_on': 'تشغيل مؤشرات الصوت',
  'mixer.standby_tip': 'يصل وضع الاستعداد كل المداخل ويشغّل المزيج دون إرسال شيء: تتحرك المؤشرات ويمكن ضبط المستويات وتعلّم بصمة الضجيج قبل بدء البث.',
  'mixer.toast.standby': 'في وضع الاستعداد: المداخل متصلة ولا يُرسل شيء.',
  'mixer.rec_also': 'تسجيل',
  'mixer.rec_start': 'تسجيل',
  'mixer.rec_on': 'REC',
  'mixer.rec_skipped': 'لا يُسجَّل: المساحة الحرة على هذا الخادم أقل من 2 جيجابايت.',
  'mixer.recordings': 'التسجيلات',
  'mixer.rec_delete_sure': 'هل تريد الحذف نهائيًا؟',
  'mixer.toast.rec_deleted': 'تم حذف التسجيل.',
  'mixer.stream_stop': 'إيقاف البث',
  'mixer.stream_state.starting': 'جارٍ البدء',
  'mixer.stream_note': 'يُرمَّز البث على هذا الخادم ويستهلك من نواة إلى نواتين أثناء عمله. يشغّل هذا الخادم حتى {max} في الوقت نفسه. حدد "تسجيل" للاحتفاظ بنسخة عليه أيضًا (ملف Matroska، نحو 1.6 جيجابايت في الساعة بدقة 720p)، أو أضف وجهة "التسجيل في ملف" للتسجيل دون بث.',
  'mixer.stream_unavailable.hosted': 'يعمل البث إلى الخارج على الخوادم ذاتية الاستضافة. في الخدمة المستضافة يُرتَّب باتفاقية للمؤسسات: تواصل معنا.',
  'mixer.stream_unavailable.no_ffmpeg': 'يحتاج البث إلى الخارج إلى ffmpeg على هذا الخادم، ولم يُعثر عليه. ثبّته وأعد التشغيل.',
  'mixer.stream_unavailable.no_browser': 'يحتاج البث إلى الخارج إلى متصفح Chromium على هذا الخادم. ثبّت واحدًا واضبط CHROME_PATH ثم أعد التشغيل.',
  'mixer.licence.title': 'إشعار الترخيص.',
  'mixer.licence.gpl': 'لا يحتوي ScreenTinker على كود GPL ولا يتضمن ffmpeg. يستخدم البث نسخة ffmpeg المثبّتة على هذا الخادم ({version})، وهي مبنية برخصة GPL. لا مشكلة في تشغيلها، وإذا أعدت توزيع هذا الخادم معها فتسري رخصة GPL على نسخة ffmpeg تلك.',
  'mixer.licence.nonfree': 'لا يحتوي ScreenTinker على كود GPL ولا يتضمن ffmpeg. يستخدم البث نسخة ffmpeg المثبّتة على هذا الخادم ({version})، وهي من نوع "nonfree": يمكن استخدامها هنا ولا يجوز إعادة توزيعها.',
  'mixer.licence.lgpl': 'يستخدم البث نسخة ffmpeg المثبّتة على هذا الخادم (برخصة LGPL). لا يتضمن ScreenTinker برنامج ffmpeg.',
  'mixer.toast.stream_starting': 'جارٍ بدء البث. يستغرق ظهوره بضع ثوانٍ.',
  'mixer.toast.stream_added': 'تم حفظ الوجهة. اعرض مصدرًا عليها ثم ابدأ البث.',

  // ---- moveserver ----
  'moveserver.title': 'الانتقال إلى خادم جديد',
  'moveserver.warning': '<strong>تحذير:</strong> يطلب هذا من كل الأجهزة ({n}) في "{workspace}" الانتقال إلى عنوان خادم جديد. يتأكد كل جهاز من إمكانية الوصول إلى العنوان قبل الانتقال ويبقى على خادمه الحالي إن تعذّر ذلك، لكن العنوان الخاطئ الذي يمكن الوصول إليه يوجّه مساحة العمل كلها إلى خادم خاطئ. لا تتابع إلا لانتقال مخطط له.',
  'moveserver.url_label': 'عنوان الخادم الجديد',
  'moveserver.type_label': 'اكتب اسم مساحة العمل ({name}) للتأكيد',
  'moveserver.confirm_btn': 'نقل الأجهزة',
  'moveserver.failed': 'تعذّر إرسال أمر النقل.',

  // ---- noc ----
  'noc.graph_label': 'مخطط شبكة خوادم هذا الخادم',
  'noc.subtitle': 'شبكة خوادم هذا الخادم مباشرة. تتحدّث كل {s} ث ما دامت هذه الصفحة مفتوحة.',
  'noc.role.players': 'مشغّلات',
  'noc.role.cache': 'تخزين مؤقت',
  'noc.kv.cache': 'تخزين مؤقت',
  'noc.role.relay': 'ترحيل',
  'noc.role.redistributes': 'يعيد التوزيع',
  'noc.state.lagging': 'متأخر',
  'noc.state.down': 'متوقف',
  'noc.state.revoked': 'مُلغى',
  'noc.state.unknown': 'غير معروف',
  'noc.kv.unknown': 'غير معروف',
  'noc.kind.replica': 'نسخة مطابقة',
  'noc.kind.primary': 'أساسي',
  'noc.kind.server': 'خادم',
  'noc.kind.hub': 'مركز',
  'noc.kind.site': 'موقع',
  'noc.kind.parent': 'أعلى',
  'noc.kind.child': 'أدنى',
  'noc.hops_one': 'قفزة واحدة',
  'noc.hops_other': '{n} قفزة',
  'noc.hops_two': 'قفزتان',
  'noc.hops_few': '{n} قفزات',
  'noc.hops_via_one': 'قفزة واحدة عبر {via}',
  'noc.hops_via_other': '{n} قفزة عبر {via}',
  'noc.hops_via_two': 'قفزتان عبر {via}',
  'noc.hops_via_few': '{n} قفزات عبر {via}',
  'noc.cap_lag': '{state} · تأخر النسخ {lag}',
  'noc.cap_outbox': 'الصادر {n}',
  'noc.cap_acked': '{state} · المؤكد {acked}/{head}',
  'noc.disk_free': 'المتاح {bytes}',
  'noc.disk_free_pct': 'المتاح {bytes} ({pct}%)',
  'noc.host_title': 'هذه العملية، بعينة عند كل تحديث. تعني الشرطة أن القياس تعذّر.',
  'noc.host_line': 'هذا الخادم: المعالج {cpu} · الذاكرة {ram}',
  'noc.disk_title': 'المساحة الحرة على القرص الذي يحوي DATA_DIR',
  'noc.disk': 'القرص {value}',
  'noc.disk_low': 'القرص {value}، أقل من 10%',
  'noc.as_of': 'حتى {time}',
  'noc.chip_online': 'المتصل {online}/{total}',
  'noc.chip_here': 'هنا {n}',
  'noc.chip_via_replica': 'عبر نسخة مطابقة {n}',
  'noc.via_child': 'عبر خادم أدنى',
  'noc.list_screens': 'الشاشات المتصلة {online}/{total}',
  'noc.list_attention': 'يحتاج إلى انتباه',
  'noc.list_link': 'الربط {from} ← {to}: {caption}',
  'noc.select_hint': 'اختر خادمًا لعرض روابطه وعدّاداته.',
  'noc.kv.state': 'الحالة',
  'noc.kv.copy_lag': 'تأخر النسخ (عمر آخر تغيير مطبّق)',
  'noc.kv.phase': 'المرحلة',
  'noc.kv.applied_rev': 'المراجعة المطبّقة',
  'noc.kv.error': 'الخطأ',
  'noc.kv.outbox_depth': 'عدد العناصر الصادرة',
  'noc.kv.outbox_oldest': 'أقدم عنصر صادر',
  'noc.kv.events_applied': 'الأحداث المطبّقة',
  'noc.kv.expired_refused': 'المنتهية / المرفوضة عند الحد',
  'noc.kv.outbox_error': 'خطأ الصادر',
  'noc.kv.cache_value': '{used} من {cap} (الملفات {files})',
  'noc.kv.pinned': 'المثبّت',
  'noc.kv.stored_run': 'المخزّن منذ التشغيل',
  'noc.kv.cache_error': 'خطأ التخزين المؤقت',
  'noc.kv.commands_delivered': 'الأوامر المسلَّمة هنا',
  'noc.kv.acked_head': 'المراجعة المؤكدة / الأحدث',
  'noc.kv.commands_relayed': 'الأوامر المرحّلة إلى الأعلى',
  'noc.kv.buffered_up': 'المؤجل إلى الأعلى',
  'noc.kv.last_error': 'آخر خطأ',
  'noc.kv.cpu': 'المعالج (هذه العملية، % من نواة واحدة، و250% = نواتان ونصف)',
  'noc.kv.mem_used': 'الذاكرة المستخدمة',
  'noc.kv.rss': 'الذاكرة المقيمة',
  'noc.kv.disk_free': 'المتاح على القرص (DATA_DIR)',
  'noc.kv.a_of_b': '{a} من {b}',
  'noc.reports_here': 'يرسل تقاريره إلى هذا الخادم',
  'noc.reports_to': 'يرسل هذا الخادم تقاريره إليه',
  'noc.counts_prefix': 'الشاشات:',
  'noc.counts_online_of': 'متصلة من',
  'noc.counts_stale': 'القديمة {n}',
  'noc.counts_here': 'المتصلة هنا {n}',
  'noc.counts_replica': 'المتصلة بنسخة مطابقة {n}',
  'noc.col.seen': 'آخر ظهور',
  'noc.col.storage_free': 'المساحة المتاحة',
  'noc.status_online': 'متصلة',
  'noc.seen_title': 'الثواني منذ آخر إشارة أو ملخص من الجهاز',
  'noc.more': '…و{n} غيرها، راجع',
  'noc.more_link': 'قائمة الشاشات',
  'noc.stale_first': 'الأقدم أولًا. حتى {time}، وتتحدّث مع المخطط ما دام هذا الخادم محددًا.',
  'noc.no_screens_node': 'لا توجد شاشات على هذا الخادم.',
  'noc.loading_screens': 'جارٍ تحميل الشاشات…',
  'noc.last_alerts': 'آخر التنبيهات',
  'noc.alert_ago': 'قبل {age}',
  'noc.alert_closed': 'مغلق',
  'noc.links': 'الروابط',
  'noc.no_direct_link': 'لا يوجد رابط مباشر. يُوصل إليه عبر خادم آخر.',

  // ---- onvif ----
  'onvif.src_title': 'كاميرا ONVIF',
  'onvif.panel_title': 'كاميرا ONVIF',
  'onvif.src_desc': 'اعثر على كاميرا مراقبة على الشبكة واعرض بثها، مع التحريك والإمالة والتكبير إن كانت تدعمها.',
  'onvif.loading': 'جارٍ التحقق من طريقة وصول مساحة العمل هذه إلى الكاميرات…',
  'onvif.via_label': 'الوصول إلى الكاميرات من',
  'onvif.via_help': 'الكاميرات على شبكة خاصة. اختر شاشة على الشبكة نفسها، أو هذا الخادم إذا كان يعمل عليها.',
  'onvif.via_screen_offline': '{name} (غير متصلة)',
  'onvif.no_bridge': 'لا تستطيع أي شاشة هنا البحث عن الكاميرات بعد. حدّث مشغّل إحدى الشاشات، أو اطلب من المسؤول فتح شبكة هذا الخادم.',
  'onvif.search': 'البحث في الشبكة',
  'onvif.searching': 'جارٍ البحث…',
  'onvif.found_n_one': 'عُثر على كاميرا واحدة.',
  'onvif.found_n_other': 'عُثر على {n} كاميرا.',
  'onvif.found_n_two': 'عُثر على كاميرتين.',
  'onvif.found_n_few': 'عُثر على {n} كاميرات.',
  'onvif.found_none': 'لم تستجب أي كاميرا. اكتب العنوان بدلًا من ذلك.',
  'onvif.unnamed': 'كاميرا بلا اسم',
  'onvif.address_label': 'عنوان الكاميرا',
  'onvif.address_help': 'عنوان IP أو اسم مضيف، مثل 192.168.1.20. أضف ‎:port إذا كانت الكاميرا تستخدم منفذًا آخر.',
  'onvif.password_help': 'تُحفظ مشفّرة على الخادم ولا تظهر مرة أخرى.',
  'onvif.connected_as': 'متصل بـ {name}',
  'onvif.can_ptz': 'تدعم التحريك والإمالة والتكبير',
  'onvif.ptz_badge': 'PTZ',
  'onvif.stream_help': 'الأول عادةً هو البث بأعلى جودة، والأصغر يوفّر البيانات.',
  'onvif.add': 'إضافة كاميرا',
  'onvif.toast_added': 'تمت إضافة الكاميرا.',
  'onvif.err_address': 'أدخل عنوان الكاميرا.',
  'onvif.panel_hint': '‏{name}. تؤثر هذه في الكاميرا فورًا.',
  'onvif.new_snapshot': 'لقطة جديدة',
  'onvif.refresh_stream': 'طلب عنوان البث من جديد',
  'onvif.change_password': 'تغيير كلمة مرور الكاميرا',
  'onvif.save_password': 'حفظ كلمة المرور',
  'onvif.password_saved': 'تم حفظ كلمة المرور.',
  'onvif.snapshot_done': 'تم تحديث اللقطة.',
  'onvif.refresh_done': 'تم تحديث عنوان البث.',
  'onvif.ptz_title': 'التحريك والإمالة والتكبير',
  'onvif.ptz_up': 'إمالة للأعلى',
  'onvif.ptz_down': 'إمالة للأسفل',
  'onvif.ptz_left': 'تحريك لليسار',
  'onvif.ptz_right': 'تحريك لليمين',
  'onvif.ptz_home': 'الموضع الأساسي',
  'onvif.ptz_presets_loading': 'جارٍ تحميل المواضع المحفوظة…',
  'onvif.ptz_go': 'انتقال',
  'onvif.ptz_no_presets': 'لا توجد مواضع محفوظة',

  // ---- org_leave ----
  'org_leave.title': 'مؤسساتك',
  'org_leave.intro': 'مغادرة مؤسسة تزيلك من كل مساحات العمل فيها. تبقى فيها الشاشات والمحتوى والقوائم التي أنشأتها، وتُحتسب من خطة مالكها بعد ذلك.',
  'org_leave.none': 'لست عضوًا في أي مؤسسة.',
  'org_leave.member': 'عضو',
  'org_leave.you_own': 'أنت مالكها',
  'org_leave.leave': 'مغادرة',
  'org_leave.new_owner': 'المالك الجديد',
  'org_leave.hand_over_and_leave': 'نقل الملكية والمغادرة',
  'org_leave.sole_owner': 'لا أحد غيرك فيها. ادعُ شخصًا ليتسلمها، أو احذفها مع حسابك أدناه.',
  'org_leave.last_admin': 'أنت المسؤول الوحيد عن {names}. عيّن مسؤولًا آخر هناك أولًا.',
  'org_leave.confirm': 'هل تريد مغادرة {org}؟ ستفقد الوصول إلى كل مساحات العمل فيها.',
  'org_leave.confirm_owner': 'هل تريد تعيين {who} مالكًا لـ {org} ومغادرتها؟ ستفقد الوصول إلى كل مساحات العمل فيها.',
  'org_leave.confirm_plan': 'هل تريد نقل الملكية والمغادرة على أي حال؟',
  'org_leave.failed': 'تعذّرت المغادرة.',
  'org_leave.tokens_stop_one': 'أنشأت هنا أيضًا رمز API واحدًا. يتوقف عن العمل عند مغادرتك (لا يعمل الرمز إلا ما دام منشئه في مساحة عمله). يمكن لمسؤولي المؤسسة رؤيته في الإعدادات، رموز API.',
  'org_leave.tokens_stop_other': 'أنشأت هنا أيضًا {n} رمز API. تتوقف عن العمل عند مغادرتك (لا يعمل الرمز إلا ما دام منشئه في مساحة عمله). يمكن لمسؤولي المؤسسة رؤيتها في الإعدادات، رموز API.',
  'org_leave.tokens_stop_two': 'أنشأت هنا أيضًا رمزي API. يتوقفان عن العمل عند مغادرتك (لا يعمل الرمز إلا ما دام منشئه في مساحة عمله). يمكن لمسؤولي المؤسسة رؤيتهما في الإعدادات، رموز API.',
  'org_leave.tokens_stop_few': 'أنشأت هنا أيضًا {n} رموز API. تتوقف عن العمل عند مغادرتك (لا يعمل الرمز إلا ما دام منشئه في مساحة عمله). يمكن لمسؤولي المؤسسة رؤيتها في الإعدادات، رموز API.',

  // ---- org_rename ----
  'org_rename.failed': 'تعذّرت إعادة تسمية المؤسسة.',
  'org_rename.prompt': 'الاسم الجديد لـ {name}:',
  'org_rename.done': 'تمت إعادة التسمية إلى {name}',

  // ---- orgov ----
  'orgov.title': 'كل المؤسسات',
  'orgov.see_all_short': 'كل المؤسسات',
  'orgov.subtitle': 'كل مؤسسة يمكنك الوصول إليها، ومساحات عملها وشاشاتها.',
  'orgov.what_is_org': 'المؤسسة هي نشاط تجاري واحد: مساحات عمله وشاشاته وأشخاصه وفوترته.',
  'orgov.see_all': 'اعرض كل مؤسساتك ومساحات عملك وشاشاتك في صفحة واحدة',
  'orgov.search': 'البحث في المؤسسات أو مساحات العمل',
  'orgov.only_offline': 'الشاشات غير المتصلة فقط',
  'orgov.showing': 'من {from} إلى {to} من {total} من المؤسسات',
  'orgov.page': 'الصفحة {n} من {of}',
  'orgov.screens_one': 'شاشة واحدة',
  'orgov.screens_other': '{n} شاشة',
  'orgov.screens_two': 'شاشتان',
  'orgov.screens_few': '{n} شاشات',
  'orgov.workspaces_one': 'مساحة عمل واحدة',
  'orgov.workspaces_other': '{n} مساحة عمل',
  'orgov.workspaces_two': 'مساحتا عمل',
  'orgov.workspaces_few': '{n} مساحات عمل',
  'orgov.online_n': 'المتصلة: {n}',
  'orgov.offline_n': 'غير المتصلة: {n}',
  'orgov.open_ws': 'الانتقال إلى مساحة العمل هذه',
  'orgov.current': 'أنت هنا',
  'orgov.no_screens': 'لا توجد شاشات بعد.',

  // ---- translate ----
  'translate.no_screens': 'لا توجد شاشات بعد.',

  // ---- orgov ----
  'orgov.no_workspaces': 'لا توجد مساحات عمل بعد.',
  'orgov.none_offline_here': 'كل الشاشات هنا متصلة.',
  'orgov.show_more': 'عرض {n} أخرى',
  'orgov.partial': 'ترى مساحات العمل التي دُعيت إليها في هذه المؤسسة، لا كلها.',
  'orgov.no_match': 'لا توجد مؤسسة مطابقة.',
  'orgov.none': 'لا توجد مساحات عمل لعرضها بعد.',
  'orgov.load_failed': 'تعذّر تحميل النظرة العامة.',
  'orgov.switch_failed': 'تعذّر الانتقال إلى مساحة العمل تلك.',
  'orgov.never_seen': 'لم تظهر قط',
  'orgov.seen_now': 'ظهرت الآن',
  'orgov.seen_min': 'آخر ظهور قبل {n} د',
  'orgov.seen_h': 'آخر ظهور قبل {n} س',
  'orgov.seen_d': 'آخر ظهور قبل {n} ي',

  // ---- pair_link ----
  'pair_link.title': 'هل تريد ربط هذه الشاشة؟',
  'pair_link.intro': 'مسحت رمز QR الظاهر على شاشة. تأكد من تطابق الرمز مع الظاهر عليها، ثم اربطها.',
  'pair_link.into': 'ستُضاف إلى {name}.',
  'pair_link.switch_hint': 'ستنتقل إلى مساحة العمل هذه أولًا، ثم تؤكد هناك.',
  'pair_link.warning': 'لا تربط إلا شاشة تراها أمامك. يمكن لأي شخص مسح رمز QR، لذا لا يُربط شيء حتى تضغط على "توصيل الشاشة".',
  'pair_link.switch_confirm': 'تبديل مساحة العمل',
  'pair_link.invalid': 'رابط الإقران هذا غير صالح. اكتب الرمز المكوّن من 6 أرقام الظاهر على الشاشة بدلًا منه.',
  'pair_link.failed': 'تعذّر ربط الشاشة',
  'pair_link.no_workspace': 'تعذّر التحقق من مساحة العمل التي ستنضم إليها هذه الشاشة. أعد تحميل الصفحة أو سجّل الدخول من جديد، ثم امسح الرمز مرة أخرى.',

  // ---- plans ----
  'plans.unlimited': 'مساحة تخزين غير محدودة',
  'plans.unlimited_screens': 'شاشات غير محدودة',
  'plans.n_screens': 'عدد الشاشات حتى {n}',

  // ---- player_debug ----
  'player_debug.access_denied': 'الوصول مرفوض',
  'player_debug.admin_required': 'يلزم دور مسؤول المنصة.',
  'player_debug.title': 'سجلات تتبع أخطاء المشغّل',
  'player_debug.subtitle': 'أخطاء وحالات مسجّلة من المشغّلات، ومعظمها من تلفزيونات ذكية لا يمكن الوصول إليها بأدوات المطورين.',
  'player_debug.summary': 'الملخص',
  'player_debug.ua_contains': '‏User agent يحتوي على',
  'player_debug.since': 'من (YYYY-MM-DD)',
  'player_debug.until': 'إلى (YYYY-MM-DD)',
  'player_debug.has_error': 'فيه بيانات خطأ',
  'player_debug.delete_old': 'حذف الأقدم من 30 يومًا',
  'player_debug.note': 'ملاحظة:',
  'player_debug.note_body': 'قيمة يرسلها المشغّل نفسه ولا يتحقق منها الخادم. نقطة الإرسال بلا مصادقة عن قصد لتتمكن المشغّلات غير المقترنة من الإبلاغ عن الأخطاء.',
  'player_debug.logs': 'السجلات',
  'player_debug.confirm_delete_old': 'هل تريد حذف كل السجلات الأقدم من 30 يومًا؟ لا يمكن التراجع عن ذلك.',
  'player_debug.deleted_old_one': 'تم حذف سجل واحد أقدم من 30 يومًا',
  'player_debug.deleted_old_other': 'تم حذف {n} سجل أقدم من 30 يومًا',
  'player_debug.deleted_old_two': 'تم حذف سجلين أقدم من 30 يومًا',
  'player_debug.deleted_old_few': 'تم حذف {n} سجلات أقدم من 30 يومًا',
  'player_debug.deleted_old_many': 'تم حذف {n} سجلًا أقدم من 30 يومًا',
  'player_debug.delete_failed': 'فشل الحذف: {error}',
  'player_debug.total': 'الإجمالي: {n}',
  'player_debug.summary_failed': 'تعذّر تحميل الملخص: {error}',
  'player_debug.row_meta': '(الإجمالي {total}، الصفحة {page} من {pages})',
  'player_debug.no_match': 'لا توجد سجلات تطابق التصفية الحالية.',
  'player_debug.col_device_title': 'يرسلها المشغّل نفسه ولا يتحقق منها الخادم.',
  'player_debug.col_device': 'device_id (من المشغّل نفسه)',
  'player_debug.col_ua': 'User agent',
  'player_debug.col_fingerprint': 'البصمة',
  'player_debug.full_ua': '‏User agent كاملًا',
  'player_debug.load_failed': 'تعذّر التحميل: {error}',

  // ---- plugins ----
  'plugins.page.from': 'من الإضافة {name}',
  'plugins.page.unavailable': 'صفحة الإضافة هذه غير متاحة.',
  'plugins.page.unavailable_hint': 'قد تكون الإضافة معطّلة، أو لا يشمل دورك في مساحة العمل هذه الصفحة.',
  'plugins.field.password_unchanged': 'دون تغيير إذا تُرك فارغًا',

  // ---- pos ----
  'pos.square_steps_title': 'ربط Square في ثلاث خطوات',
  'pos.square_step1': 'افتح developer.squareup.com وسجّل الدخول بحساب Square. اختر "Create an application" وسمّه Screens مثلًا.',
  'pos.square_step2': 'افتح التطبيق وانتقل إلى Production من الأعلى، ثم افتح Credentials وانسخ Production access token.',
  'pos.square_step3': 'الصقه أدناه واضغط على "اختبار الاتصال"، ثم اختر موقع متجرك.',
  'pos.square_token_note': 'يمنح Square هذا الرمز وصولًا كاملًا إلى حسابك. لا يقرأ به ScreenTinker إلا مكتبة الأصناف والمواقع، ويحفظه مشفّرًا. لا تلصقه في أي مكان آخر.',
  'pos.square_token': 'رمز الوصول',
  'pos.environment': 'حساب Square',
  'pos.env_production': 'Production (متجرك الفعلي)',
  'pos.env_sandbox': 'Sandbox (حساب للاختبار)',
  'pos.location_hint': 'اختبر الاتصال لعرض مواقعك. يطبّق الموقع أسعاره وعلامات النفاد الخاصة به.',
  'pos.secret_note': 'يُحفظ الرمز مشفّرًا ولا يظهر مرة أخرى. اتركه فارغًا عند التعديل للإبقاء على المحفوظ.',
  'pos.shopify_steps_title': 'ربط Shopify',
  'pos.shopify_step1': 'في لوحة إدارة Shopify افتح Settings ← Apps ← Develop apps واستخدم تطبيقك المخصص. إذا لم يعد متجرك يتيح إنشاء تطبيق هناك، فأنشئه في Shopify Dev Dashboard (dev.shopify.com) وثبّته على المتجر.',
  'pos.shopify_step2': 'أعطِ التطبيق إذن read_products فقط دون غيره.',
  'pos.shopify_step3': 'الصق رمز الوصول إلى Admin API (يبدأ بـ shpat_)، أو معرّف العميل وسره لتطبيق من Dev Dashboard، ثم اضغط على "اختبار ومعاينة".',
  'pos.store_domain': 'عنوان المتجر',
  'pos.store_domain_hint': 'عنوان ‎.myshopify.com، وتجده في إدارة Shopify ← Settings ← Domains.',
  'pos.store_domain_bad': 'أدخل عنوان المتجر على ‎.myshopify.com، مثل my-cafe.myshopify.com',
  'pos.connect_with': 'الربط باستخدام',
  'pos.connect_token': 'رمز الوصول إلى Admin API',
  'pos.admin_token': 'رمز الوصول إلى Admin API',
  'pos.connect_client_credentials': 'معرّف العميل وسره',
  'pos.admin_token_hint': 'يظهر مرة واحدة عند تثبيت التطبيق المخصص: Apps ← Develop apps ← تطبيقك ← API credentials.',
  'pos.shopify_scope_note': 'للقراءة فقط: يُرفض أي تطبيق يستطيع تغيير متجرك (أي إذن write_). تُحفظ بيانات الاعتماد مشفّرة ولا تظهر مرة أخرى.',
  'pos.collections': 'المجموعات Collections (اختياري)',
  'pos.collections_hint': 'معرّفات المجموعات (handles) بترتيب ظهور الأقسام، مثل hot-drinks, pastries. الفارغ: كل المنتجات مجمّعة حسب نوعها.',
  'pos.tag': 'المنتجات ذات هذا الوسم فقط (اختياري)',
  'pos.tag_ph': 'مثال: menu',
  'pos.tag_hint': 'أضف وسمًا في Shopify إلى المنتجات التي تريدها على الشاشة، واكتبه هنا.',
  'pos.menu_options': 'خيارات القائمة',
  'pos.include_sections': 'هذه الفئات فقط',
  'pos.include_ph': 'مثال: Coffee, Bakery',
  'pos.include_hint': 'تفصل بينها فواصل بترتيب ظهورها. الفارغ: الكل.',
  'pos.exclude_sections': 'استبعاد هذه الفئات',
  'pos.exclude_ph': 'مثال: Retail, Gift cards',
  'pos.variations': 'الأحجام والأنواع',
  'pos.variations_columns': 'جنبًا إلى جنب (حتى 4 أسعار)',
  'pos.variations_rows': 'سطر لكل منها',
  'pos.variations_first': 'الحجم الأول فقط',
  'pos.variations_hint': 'جنبًا إلى جنب: حدد تسميات أسعار مطابقة (مثل صغير, كبير) في قائمة الطعام.',
  'pos.price_format': 'الأسعار',
  'pos.price_currency': 'بعملة المتجر ($3.50)',
  'pos.price_number': 'الرقم فقط (تضيف القائمة العملة)',
  'pos.locale_ph': 'مثال: ar-EG أو en-US',
  'pos.hide_sold_out': 'إخفاء الأصناف النافدة',
  'pos.sync_note': 'تصل تغييرات الأسعار إلى الشاشات عند المزامنة التالية (كل 5 دقائق افتراضيًا)، أو اضغط على "المزامنة الآن" في البطاقة.',
  'pos.token_required': 'أدخل رمز الوصول.',
  'pos.client_required': 'أدخل معرّف العميل وسره.',
  'pos.test_ok': 'متصل، الأصناف في القائمة: {n}. ‏{currency}',
  'pos.menu_from_pos': 'أو خذ القائمة من نظام متجرك:',
  'pos.menu_from_square': 'القائمة من Square',
  'pos.menu_from_shopify': 'القائمة من Shopify',
  'pos.menu_ds_hint': 'تأتي الأصناف والأسعار وعلامات النفاد من متجرك وتتحدّث عند كل مزامنة. تصل الأسعار منسّقة، فلا يُستخدم إعداد العملة أعلاه إلا إذا ضُبط المصدر على "الرقم فقط".',

  // ---- private_ai ----
  'private_ai.badge': 'خاص: تبقى البيانات على شبكتك',
  'private_ai.badge_tip': 'تُرسل طلبات الذكاء الاصطناعي إلى خادم على شبكتك، لا إلى مزوّد سحابي.',
  'private_ai.where': 'أين يعمل الذكاء الاصطناعي؟',
  'private_ai.mode_custom': 'السحابة أو خدمتك الخاصة',
  'private_ai.mode_custom_desc': 'OpenAI أو أي عنوان متوافق معها، بمفتاحك الخاص.',
  'private_ai.mode_local': 'محلي / خاص',
  'private_ai.mode_local_desc': 'خادم ذكاء اصطناعي على شبكتك: Ollama أو LM Studio أو llama.cpp أو vLLM أو LocalAI.',
  'private_ai.policy_on_note': 'لا تسمح مؤسستك إلا بالذكاء الاصطناعي الخاص، لذا مزوّدو السحابة متوقفون.',
  'private_ai.base_url': 'عنوان خادم الذكاء الاصطناعي',
  'private_ai.base_url_hint': 'Ollama: http://<computer>:11434/v1 · LM Studio: http://<computer>:1234/v1',
  'private_ai.api_key': 'مفتاح API (اختياري)',
  'private_ai.api_key_ph': 'اتركه فارغًا إذا كان خادمك بلا مفتاح',
  'private_ai.test': 'اختبار وعرض النماذج',
  'private_ai.test_failed': 'تعذّر الوصول إلى خادم الذكاء الاصطناعي.',
  'private_ai.test_first': 'اختبر الخادم لعرض نماذجه',
  'private_ai.image_none': 'بلا صور',
  'private_ai.image_hint': 'فقط إذا كان خادمك يستطيع إنشاء الصور (مثل LocalAI مع Stable Diffusion).',
  'private_ai.models_found_one': 'متصل. عُثر على نموذج واحد.',
  'private_ai.models_found_other': 'متصل. عُثر على {n} نموذج.',
  'private_ai.models_found_two': 'متصل. عُثر على نموذجين.',
  'private_ai.models_found_few': 'متصل. عُثر على {n} نماذج.',
  'private_ai.models_found_many': 'متصل. عُثر على {n} نموذجًا.',
  'private_ai.public_address': 'هذا العنوان على الإنترنت العام، فتخرج الطلبات من شبكتك.',
  'private_ai.not_allowed_title': '‏{host} على شبكة خاصة، ولا يُسمح لهذا الخادم بالاتصال به بعد.',
  'private_ai.not_allowed_body': 'لحماية الخادم تُحظر العناوين الخاصة ما لم يسمح بها مسؤول. السماح بهذا المضيف وحده لا يفتح شيئًا آخر على شبكتك.',
  'private_ai.allow_btn': 'السماح بـ {host} للذكاء الاصطناعي',
  'private_ai.allow_scope': 'هذا المضيف فقط، ولطلبات الذكاء الاصطناعي في مؤسستك فقط.',
  'private_ai.ask_admin': 'اطلب من مسؤول الخادم السماح بهذا المضيف وحده.',
  'private_ai.env_hint': 'أو اضبط هذا في بيئة الخادم وأعد تشغيله:',
  'private_ai.allowed': 'تم السماح بـ {host} للذكاء الاصطناعي.',
  'private_ai.policy_blocks': 'لا تسمح مؤسستك إلا بالذكاء الاصطناعي الخاص، وهذا العنوان ليس على شبكة خاصة.',
  'private_ai.need_url': 'أدخل عنوان الخادم أولًا.',
  'private_ai.need_model': 'أدخل عنوان الخادم واختر نموذجًا للنصوص.',
  'private_ai.saved': 'تم حفظ إعدادات الذكاء الاصطناعي.',
  'private_ai.saved_private': 'تم الحفظ. يعمل الذكاء الاصطناعي الآن على شبكتك.',
  'private_ai.policy': 'السماح بالذكاء الاصطناعي الخاص فقط في هذه المؤسسة',
  'private_ai.policy_desc': 'يخفي ويحظر مزوّدي السحابة والصور المستضافة لدى ScreenTinker. لا يمكن استخدام سوى خوادم الذكاء الاصطناعي على شبكتك.',
  'private_ai.policy_saved_on': 'لا يُسمح الآن إلا بالذكاء الاصطناعي الخاص.',
  'private_ai.policy_saved_off': 'عاد السماح بالذكاء الاصطناعي السحابي.',
  'private_ai.off_title': 'لم يُضبط الذكاء الاصطناعي لمساحة العمل هذه بعد.',
  'private_ai.off_admin': 'اربط خادم ذكاء اصطناعي على شبكتك (تبقى بياناتك هناك) أو مزوّدًا سحابيًا، ثم عد إلى هنا.',
  'private_ai.off_member': 'اطلب من مسؤول مساحة العمل ضبط الذكاء الاصطناعي. كل ما عداه يعمل دونه.',
  'private_ai.open_settings': 'فتح إعدادات الذكاء الاصطناعي',

  // ---- repeat ----
  'repeat.once': 'مرة في كل دورة',
  'repeat.every_sec': 'كل {n} ث',
  'repeat.hint': 'عرض هذا العنصر أكثر: يُوزَّع على الدورة بهذا الفاصل تقريبًا. للترتيب المتسلسل فقط.',
  'repeat.toast_saved': 'تم الحفظ. انشر التغييرات لتظهر على الشاشات.',

  // ---- rlib ----
  'rlib.toolbar_label': 'البحث والتصفية والترتيب',
  'rlib.search_label': 'البحث بالاسم',
  'rlib.search_placeholder': 'البحث بالاسم',
  'rlib.search_all_note': 'البحث يشمل كل شيء، لا هذا المجلد فقط.',
  'rlib.filter_any': '{label}: الكل',
  'rlib.chip': '{label}: {v}',
  'rlib.root': 'المستوى الأعلى (بلا مجلد)',
  'rlib.no_folders': 'لا توجد مجلدات بعد. تنظّم المجلدات هذه القائمة فقط، ولا تغيّر أبدًا ما يُعرض.',
  'rlib.select_shown': 'تحديد كل الظاهر ({count})',
  'rlib.move_to_folder': 'نقل إلى مجلد',
  'rlib.moved_root': 'تم نقل {count} إلى المستوى الأعلى.',
  'rlib.in_folder': 'في المجلد {path}',
  'rlib.show_more': 'عرض {count} أخرى (المتبقي {left})',
  'rlib.empty': 'لا يوجد شيء هنا بعد.',
  'rlib.empty_filtered': 'لا شيء يطابق البحث والتصفية.',
  'rlib.empty_folder': 'هذا المجلد فارغ.',
  'rlib.empty_folder_hint': 'حدد عناصر واختر "نقل إلى مجلد"، أو اسحبها إلى مجلد.',
  'rlib.empty_view': 'لا يوجد شيء في هذا العرض.',
  'rlib.sort.modified': 'آخر تعديل',
  'rlib.folder.move': 'نقل المجلد',
  'rlib.folder.move_title': 'نقل المجلد "{name}"',
  'rlib.folder.moved': 'تم نقل المجلد',
  'rlib.folder.delete_body': 'تنتقل المجلدات والعناصر التي بداخله إلى {parent}. لا يُحذف شيء منها ولا تتغير أي شاشة.',

  // ---- screen_share ----
  'screen_share.start': 'مشاركة شاشتي',
  'screen_share.simple.none_title': 'مشاركة شاشتي',
  'screen_share.guest_page.go': 'مشاركة شاشتي',
  'screen_share.stop': 'إيقاف المشاركة',
  'screen_share.stopped': 'أوقفت المشاركة، وعادت الشاشة إلى محتواها المعتاد.',
  'screen_share.include_audio': 'تضمين الصوت',
  'screen_share.pick_failed': 'تعذّر على متصفحك بدء المشاركة. حاول من جديد أو جرّب متصفحًا آخر.',
  'screen_share.already_sharing': 'أنت تشارك مع {name} بالفعل. أوقف ذلك أولًا.',
  'screen_share.unsupported.insecure': 'تحتاج مشاركة الشاشة إلى عنوان آمن (https). اطلب من المسؤول فتح هذه الصفحة عبر https.',
  'screen_share.unsupported.no_webrtc': 'لا يستطيع هذا المتصفح إرسال الفيديو. جرّب إصدارًا حديثًا من Chrome أو Edge أو Firefox أو Safari.',
  'screen_share.unsupported.no_display_media': 'لا يستطيع هذا المتصفح مشاركة شاشته. استخدم Chrome أو Edge أو Firefox أو Safari على كمبيوتر، فمعظم الهواتف لا تشارك شاشتها من المتصفح.',
  'screen_share.reason.generic': 'توقفت مشاركة الشاشة فجأة. حاول من جديد.',
  'screen_share.reason.stopped_by_sharer': 'أوقفت المشاركة.',
  'screen_share.reason.stopped_by_owner': 'أوقف المشاركةَ شخصٌ يدير هذه الشاشة.',
  'screen_share.reason.max_duration': 'بلغت المشاركة حدها الزمني، وعادت الشاشة إلى محتواها المعتاد.',
  'screen_share.reason.connection_failed': 'تعذّر اتصال جهازك بالشاشة. قد تمنع الشبكة بينكما الفيديو المباشر، ويمكن للمسؤول ضبط خادم TURN.',
  'screen_share.reason.screen_unreachable': 'لم تستجب الشاشة. تأكد من أنها تعمل ومتصلة، ثم حاول من جديد.',
  'screen_share.reason.screen_offline': 'انقطع اتصال الشاشة.',
  'screen_share.reason.screen_left': 'قطعت الشاشة الاتصال.',
  'screen_share.reason.screen_unsupported': 'لا تستطيع هذه الشاشة عرض شاشة مشارَكة.',
  'screen_share.reason.unsupported': 'لا تستطيع هذه الشاشة عرض شاشة مشارَكة.',
  'screen_share.reason.signalling_closed': 'انقطع الاتصال بالخادم.',
  'screen_share.reason.signalling_failed': 'تعذّر الوصول إلى الخادم لبدء المشاركة.',
  'screen_share.reason.invalid_ticket': 'لم تُقبل هذه المشاركة. ابدأ من جديد.',
  'screen_share.reason.not_connected': 'استغرق بدء المشاركة وقتًا طويلًا. ابدأ من جديد.',
  'screen_share.reason.disabled_by_admin': 'أوقف مسؤول مشاركة الشاشة.',
  'screen_share.reason.sharer_left': 'انتهت المشاركة.',
  'screen_share.reason.disabled': 'مشاركة الشاشة غير متاحة على هذا الخادم.',
  'screen_share.reason.workspace_disabled': 'مشاركة الشاشة متوقفة في مساحة العمل هذه.',
  'screen_share.reason.offline': 'الشاشة غير متصلة.',

  // ---- sv ----
  'sv.reason.offline': 'الشاشة غير متصلة.',

  // ---- screen_share ----
  'screen_share.reason.busy': 'يشارك شخص آخر مع هذه الشاشة بالفعل.',
  'screen_share.reason.emergency': 'يظهر تنبيه طوارئ على هذه الشاشة، فلا يمكنها عرض مشاركة الآن. حاول بعد انتهاء التنبيه.',
  'screen_share.reason.invalid_code': 'هذا الرمز غير صالح. تحقق من الرمز الظاهر على الشاشة، فهو يتغير بعد كل استخدام وكل 10 دقائق.',
  'screen_share.state.connecting': 'جارٍ الاتصال بالشاشة…',
  'screen_share.state.negotiating': 'الشاشة تستجيب…',
  'screen_share.state.live': 'شاشتك معروضة الآن.',
  'screen_share.bar.sharing_to': 'المشاركة مع {name}',
  'screen_share.simple.live_title': 'المشاركة مع {name}',
  'screen_share.card.title': 'مشاركة الشاشة',
  'screen_share.settings.title': 'مشاركة الشاشة',
  'screen_share.card.explain': 'اعرض شاشة جهازك هنا من متصفحك. تعود الشاشة إلى محتواها المعتاد عند التوقف أو بعد {minutes} من الدقائق. لا يُسجَّل شيء.',
  'screen_share.card.now': 'يشارك {name} الآن (منذ {time})',
  'screen_share.card.now_guest': 'يشارك {name} (ضيف) الآن (منذ {time})',
  'screen_share.card.kick': 'إيقاف هذه المشاركة',
  'screen_share.card.kicked': 'توقفت المشاركة، وعادت الشاشة إلى محتواها المعتاد.',
  'screen_share.card.unsupported': 'لا يستطيع مشغّل هذه الشاشة عرض شاشة مشارَكة. تعمل مشاركة الشاشة على مشغّل الويب وتطبيقات Android وWindows وmacOS وRaspberry Pi وiPad وشاشات Samsung Tizen 10 والأحدث.',
  'screen_share.card.workspace_off': 'مشاركة الشاشة متوقفة في مساحة العمل هذه. يمكن لمسؤول مساحة العمل تفعيلها من "الأعضاء".',
  'screen_share.card.offline': 'الشاشة غير متصلة. يجب أن تكون متصلة لعرض شاشة مشارَكة.',
  'screen_share.card.view_only': 'يمكنك مشاهدة هذه الشاشة، لا المشاركة معها.',
  'screen_share.guest.toggle': 'رمز غرفة الاجتماعات',
  'screen_share.guest.explain': 'اعرض رمزًا على هذه الشاشة ليتمكن أي شخص في الغرفة من مشاركة شاشته عبر ‎/share دون حساب. يتغير الرمز بعد كل استخدام وكل 10 دقائق.',
  'screen_share.guest.on_toast': 'تعرض الشاشة الآن رمز مشاركة.',
  'screen_share.guest.off_toast': 'رمز المشاركة متوقف على هذه الشاشة.',
  'screen_share.settings.explain': 'اسمح للمحررين بعرض شاشات أجهزتهم على شاشة من متصفحاتهم، وللشاشات ذات رمز غرفة الاجتماعات باستقبال مشاركات الضيوف. إيقاف هذا ينهي أي مشاركة جارية.',
  'screen_share.settings.toggle': 'السماح بمشاركة الشاشة في مساحة العمل هذه',
  'screen_share.settings.on_toast': 'مشاركة الشاشة مفعّلة في مساحة العمل هذه.',
  'screen_share.settings.off_toast': 'مشاركة الشاشة متوقفة في مساحة العمل هذه.',
  'screen_share.simple.task_desc': 'اعرض جهازك على شاشة، مثالي للاجتماعات',
  'screen_share.simple.none': 'لا تستطيع أي من شاشاتك عرض شاشة مشارَكة بعد. تعمل على مشغّل الويب وتطبيقات Android وWindows وmacOS وRaspberry Pi وiPad وشاشات Samsung Tizen 10 والأحدث.',
  'screen_share.simple.pick_title': 'مع أي شاشة تريد المشاركة؟',
  'screen_share.simple.choose_title': 'مشاركة شاشتك مع {name}',
  'screen_share.simple.choose_lead': 'سيسألك المتصفح عما تريد مشاركته: شاشتك كلها أو نافذة أو علامة تبويب. تعرضه الشاشة حتى تضغط على "إيقاف".',
  'screen_share.simple.choose_btn': 'اختيار ما تريد مشاركته',
  'screen_share.simple.live_hint': 'أبقِ هذه العلامة مفتوحة أثناء المشاركة، فإغلاقها يوقف المشاركة.',
  'screen_share.simple.done_title': 'توقفت المشاركة',
  'screen_share.simple.done': 'عادت الشاشة إلى محتواها المعتاد.',
  'screen_share.simple.again': 'المشاركة من جديد',
  'screen_share.guest_page.title': 'مشاركة شاشتك',
  'screen_share.guest_page.lead': 'أدخل الرمز الظاهر على الشاشة أمامك. سيسألك المتصفح عما تريد مشاركته.',
  'screen_share.guest_page.code': 'الرمز على الشاشة',
  'screen_share.guest_page.name': 'اسمك (يظهر على الشاشة)',
  'screen_share.guest_page.need_code': 'أدخل الرمز الظاهر على الشاشة.',
  'screen_share.guest_page.slow_down': 'محاولات كثيرة. انتظر دقيقة ثم حاول من جديد.',
  'screen_share.card.unsupported_platform': 'لا تستطيع هذه الشاشة عرض مشاركة الشاشة ({player}).',
  'screen_share.card.unsupported_update': 'لا تستطيع هذه الشاشة عرض مشاركة الشاشة بعد ({player}). حدّث تطبيق ScreenTinker عليها لتستطيع ذلك.',
  'screen_share.card.unsupported_browser': 'لا يستطيع متصفح هذه الشاشة عرض مشاركة الشاشة. تدعمها الإصدارات الحديثة من Chrome وEdge وFirefox وSafari، ولا تدعمها مشغّلات LG webOS وBrightSign وFire TV.',
  'screen_share.card.unsupported_tizen': 'لا تستطيع هذه الشاشة عرض مشاركة الشاشة (Samsung Tizen). يلزم شاشة Samsung بنظام Tizen 10 (طُرز 2026) أو أحدث.',
  'screen_share.card.also': 'العرض أيضًا على…',
  'screen_share.card.also_hint': 'شارك مع هذه الشاشة ومع شاشات أخرى ({more} كحد أقصى) في الوقت نفسه.',
  'screen_share.card.also_none': 'لا توجد شاشة أخرى في مساحة العمل هذه تستطيع عرض مشاركة الشاشة.',
  'screen_share.card.now_multi': 'يشارك {name} مع عدة شاشات ({count}) الآن (منذ {time})',
  'screen_share.card.kick_one': 'الإيقاف على هذه الشاشة',
  'screen_share.card.stop_all': 'الإيقاف على كل الشاشات ({count})',
  'screen_share.bar.sharing_to_n': 'المشاركة مع الشاشات ({count})',
  'screen_share.simple.live_title_n': 'المشاركة مع الشاشات ({count})',
  'screen_share.state.live_n': 'تُعرض على {live} من {total} من الشاشات.',
  'screen_share.multi.skipped': 'لم تتم المشاركة مع {names}: لا تستطيع عرض مشاركة الشاشة الآن.',
  'screen_share.multi.dropped': 'خرجت {name} من المشاركة، وما زالت الشاشات الأخرى تعرضها.',
  'screen_share.reason.too_many_targets': 'تصل المشاركة الواحدة إلى {max} من الشاشات كحد أقصى، لأن كل شاشة تحتاج إلى إرسال منفصل من جهازك. اختر شاشات أقل.',
  'screen_share.reason.none_available': 'لا تستطيع أي من هذه الشاشات عرض مشاركة الشاشة الآن.',
  'screen_share.group.button': 'مشاركة شاشتي مع هذه المجموعة',
  'screen_share.simple.pick_many_title': 'مع أي شاشات تريد المشاركة؟',
  'screen_share.simple.pick_many_lead': 'اضغط على شاشة واحدة أو عدة شاشات ({max} كحد أقصى).',
  'screen_share.simple.choose_title_n': 'مشاركة شاشتك مع الشاشات ({count})',
  'screen_share.card.mirrors_line': 'تظهر أيضًا على نسخها المطابقة ({count}): {names}',
  'screen_share.multi.joined': 'انضمت {name} إلى المشاركة.',
  'screen_share.multi.full': 'اتصلت {name} لكنها لا تعرض المشاركة: بلغت المشاركة أقصى عدد من الشاشات.',
  'screen_share.multi.toggle': 'السماح لعدة أشخاص بالمشاركة معًا ({max} كحد أقصى)',
  'screen_share.multi.explain': 'يمكن لعدة أشخاص ({max} كحد أقصى) عرض شاشاتهم جنبًا إلى جنب. ما دام هناك متسع لآخر، يبقى رمز غرفة الاجتماعات في زاوية الشاشة.',
  'screen_share.multi.unsupported': 'يعرض مشغّل هذه الشاشة مشاركة شخص واحد في كل مرة. حدّثه إلى مشغّل يدعم عدة أشخاص (مشغّل الويب يدعم ذلك).',
  'screen_share.multi.on_toast': 'يمكن الآن لعدة أشخاص المشاركة مع هذه الشاشة معًا.',
  'screen_share.multi.off_toast': 'عاد الحد إلى شخص واحد في كل مرة. يمكن لمن يشارك الآن المتابعة.',
  'screen_share.multi.single': 'تعرض {name} مقدّمًا واحدًا في كل مرة، لذا تعرض شخصًا آخر الآن.',
  'screen_share.card.presenters_title': 'المشاركون الآن ({count} من {slots})',
  'screen_share.card.presenter': '{name} (منذ {time})',
  'screen_share.card.presenter_guest': '{name} (ضيف، منذ {time})',
  'screen_share.card.stop_everyone': 'إيقاف الكل',
  'screen_share.card.removed': 'تمت الإزالة من الشاشة.',
  'screen_share.guest_word': 'ضيف',
  'screen_share.room.count': 'على الشاشة: {count} من {slots}',
  'screen_share.room.spotlight': 'عرض بملء الشاشة',
  'screen_share.room.unspotlight': 'إظهار الجميع',
  'screen_share.room.full_screen': 'ملء الشاشة',
  'screen_share.room.spotlight_note': 'يظهر شخص واحد بملء الشاشة، والآخرون مخفيون الآن.',
  'screen_share.room.refused': 'لا يفعل ذلك إلا أول من شارك أو من يدير هذه الشاشة.',
  'screen_share.reason.removed': 'أُزلت من الشاشة.',
  'screen_share.reason.single_presenter': 'تعرض هذه الشاشة مقدّمًا واحدًا في كل مرة.',
  'screen_share.guest_page.lead_any': 'أدخل الرمز الظاهر على الشاشة أمامك، ثم اختر ما تريد عرضه.',
  'screen_share.guest_page.go_camera': 'مشاركة الكاميرا',
  'screen_share.guest_page.camera_hint': 'وجّه هاتفك نحو سبورة أو صفحة أو منتج لتعرضه الشاشة.',
  'screen_share.guest_page.facing_back': 'الكاميرا الخلفية',
  'screen_share.guest_page.facing_front': 'الكاميرا الأمامية',
  'screen_share.guest_page.switch_camera': 'تبديل الكاميرا',
  'screen_share.guest_page.live_camera': 'صورة كاميرتك معروضة على الشاشة الآن.',
  'screen_share.guest_page.camera_denied': 'لم يُسمح باستخدام الكاميرا. اسمح بها لهذا الموقع من إعدادات المتصفح، ثم حاول من جديد.',
  'screen_share.guest_page.camera_failed': 'تعذّر تشغيل الكاميرا. أغلق التطبيقات الأخرى التي تستخدمها وحاول من جديد.',
  'screen_share.guest_page.no_screen_phone': 'لا تستطيع متصفحات الهاتف مشاركة الشاشة. يمكنك مشاركة الكاميرا بدلًا من ذلك.',
  'screen_share.guest_page.no_screen_phone_nocam': 'لا تستطيع متصفحات الهاتف مشاركة الشاشة.',
  'screen_share.guest_page.no_screen_android_app': 'لمشاركة شاشة هاتفك، استخدم تطبيق ScreenTinker.',
  'screen_share.guest_page.open_app': 'مشاركة شاشتي عبر تطبيق ScreenTinker',
  'screen_share.admin.title': 'مشاركة الشاشة: عدد الأشخاص معًا',
  'screen_share.admin.desc': 'عدد من يمكنهم المشاركة مع شاشة واحدة في الوقت نفسه، على الشاشات التي فعّل فيها مسؤول مساحة العمل "السماح لعدة أشخاص بالمشاركة معًا". كل شخص بث فيديو منفصل إلى تلك الشاشة.',
  'screen_share.admin.label': 'عدد الأشخاص معًا',
  'screen_share.admin.saved': 'تم الحفظ. يسري على من ينضم بعد الآن.',
  'screen_share.simple.app_lead': 'يطلب التطبيق من هاتفك إذن مشاركة شاشته ثم يعرضها هناك. أوقفها من الإشعار.',
  'screen_share.no_sound': 'لا يُشارَك أي صوت. يشارك Chrome وEdge الصوت من علامة تبويب (اختر علامة وأبقِ خيار مشاركة صوتها محددًا)، أو من الشاشة كلها على Windows وChromeOS. لا يستطيع Firefox وSafari مشاركة الصوت.',
  'screen_share.no_sound_tab': 'لا يُشارَك أي صوت: أُلغي خيار مشاركة صوت علامة التبويب في نافذة المتصفح. أوقف المشاركة وابدأها من جديد مع إبقائه محددًا.',
  'screen_share.no_sound_window': 'لا يُشارَك أي صوت: لا يمكن للنافذة نقل الصوت. لمشاركته شارك علامة تبويب، أو الشاشة كلها على Windows أو ChromeOS.',
  'screen_share.no_sound_screen': 'لا يُشارَك أي صوت من الشاشة كلها. على Windows وChromeOS فعّل خيار مشاركة صوت النظام في نافذة الاختيار. لا يستطيع Mac مشاركة صوت شاشته، أما علامة التبويب فتشارك الصوت دائمًا.',
  'screen_share.no_sound_browser': 'لا يُشارَك أي صوت: لا يستطيع هذا المتصفح مشاركة صوت الشاشة (Firefox وSafari لا يفعلان ذلك أبدًا). استخدم Chrome أو Edge للمشاركة مع الصوت.',
  'screen_share.sound_not_here': 'لا يستطيع هذا المتصفح مشاركة صوت الشاشة. يستطيع ذلك Chrome وEdge.',

  // ---- sitecache ----
  'sitecache.intro': 'جهاز صغير يعمل دائمًا في الموقع ينزّل وسائطك مرة واحدة، فتجلبها شاشات الموقع من الشبكة المحلية بدلًا من الإنترنت.',
  'sitecache.how': 'تتحقق الشاشات من كل ملف ببصمته وتعود إلى هذا الخادم إذا كان الجهاز بطيئًا أو متوقفًا أو مخطئًا، فهو يوفّر البيانات ولا يترك شاشة فارغة أبدًا. تستخدمه مشغّلات الويب من إعادة تشغيلها التالية، ومشغّلات Android من تحديث قائمتها التالي. راجع docs/site-cache.md.',
  'sitecache.new': 'إضافة جهاز تخزين مؤقت',
  'sitecache.empty': 'لا توجد أجهزة تخزين مؤقت بعد. أضف واحدًا لموقع فيه شاشات كثيرة أو اتصال إنترنت بطيء أو محدود.',
  'sitecache.status_offline': 'لا يرسل تقارير',
  'sitecache.status_waiting': 'بانتظار اتصال الجهاز',
  'sitecache.screens_n_one': 'شاشة واحدة',
  'sitecache.screens_n_other': '{n} شاشة',
  'sitecache.screens_n_two': 'شاشتان',
  'sitecache.screens_n_few': '{n} شاشات',
  'sitecache.groups_list': 'المجموعات: {names}',
  'sitecache.screens_list': 'الشاشات: {names}',
  'sitecache.unassigned': 'غير معيّن لأي شاشة بعد',
  'sitecache.assign': 'تعيين الشاشات',
  'sitecache.rotate': 'رمز جديد',
  'sitecache.disk_value': 'المستخدم {used}، المتاح {free}',
  'sitecache.files': 'الملفات الجاهزة',
  'sitecache.files_value': '{held} من {wanted}',
  'sitecache.hit_rate': 'نسبة الاستفادة',
  'sitecache.saved': 'ما تم توفيره من الإنترنت',
  'sitecache.served': 'ما أُرسل إلى الشاشات',
  'sitecache.mixed_content': 'يستخدم هذا الخادم https، فلا تستطيع مشغّلات الويب استخدام الجهاز إلا عبر https أيضًا (يمكن لمشغّلات Android استخدام http). راجع "HTTPS on the cache" في الوثائق.',
  'sitecache.confirm_rotate': 'هل تريد إنشاء رمز جديد لـ "{name}"؟ يتوقف الجهاز عن العمل حتى تعطيه الرمز الجديد.',
  'sitecache.confirm_delete': 'هل تريد حذف جهاز التخزين المؤقت "{name}"؟ تعود شاشاته إلى التنزيل من هذا الخادم.',
  'sitecache.deleted': 'تم حذف جهاز التخزين المؤقت.',
  'sitecache.f.name_ph': 'الحرم الرئيسي',
  'sitecache.f.url': 'العنوان الذي تصل به الشاشات إليه',
  'sitecache.f.url_hint': 'عنوان الجهاز على شبكة الموقع والمنفذ الذي يستقبل عليه، مثل http://10.0.0.5:8088. لا يتصل به هذا الخادم أبدًا، بل يتصل الجهاز بهذا الخادم.',
  'sitecache.f.enabled': 'مفعّل',
  'sitecache.setup_title': 'إعداد {name}',
  'sitecache.setup_once': 'لا يظهر هذا الرمز إلا الآن. انسخه إلى جهاز التخزين المؤقت. إذا ضاع فأنشئ رمزًا جديدًا.',
  'sitecache.setup_node': 'على Raspberry Pi أو جهاز آخر عليه Node.js 22 (من مجلد server في نسخة ScreenTinker المنزّلة)',
  'sitecache.setup_docker': 'أو باستخدام Docker',
  'sitecache.setup_next': 'ثم اختر "تعيين الشاشات". يظهر الجهاز متصلًا خلال دقيقة من تشغيله.',
  'sitecache.copied': 'تم النسخ.',
  'sitecache.copy_failed': 'تعذّر النسخ. حدد النص وانسخه يدويًا.',
  'sitecache.assign_title': 'الشاشات التي تستخدم {name}',
  'sitecache.assign_hint': 'اختر مجموعات أو شاشات أو كليهما. الشاشة المختارة هنا وحدها تستخدم هذا الجهاز حتى لو كانت مجموعتها تستخدم غيره.',

  // ---- sponsor ----
  'sponsor.banner.text': 'هل يعجبك ScreenTinker؟ إنه مجاني ومفتوح المصدر. إذا كان يفيدك فيسعدنا أن تدعم تطويره.',
  'sponsor.banner.cta': 'الدعم على GitHub',
  'sponsor.about_link': 'ادعم ScreenTinker على GitHub',
  'sponsor.banner.never': 'عدم السؤال مرة أخرى',

  // ---- support ----
  'support.title': 'وصول الدعم الفني',
  'support.desc': 'اسمح لفريق دعم ScreenTinker بالدخول إلى هذا الخادم لمدة محدودة، وعندما تطلب ذلك فقط. أنشئ رمز طلب وأرسله إلى الدعم، والرمز الذي يوقّعونه بناءً عليه يفتح جلسة واحدة محددة المدة تراها هنا ويمكنك إنهاؤها في أي لحظة. لا تستطيع جلسات الدعم إدارة المستخدمين أو الفوترة أو حذف أي شيء.',
  'support.request_btn': 'إنشاء رمز طلب دعم',
  'support.request_hint': 'صالح 24 ساعة ولمرة واحدة. لا يحدث شيء حتى يُلصق رمز دعم في صفحة الدخول لديك.',
  'support.request_code_label': 'أرسل هذا الرمز إلى الدعم:',
  'support.request_expires': 'ينتهي بعد {hours} من الساعات أو عند استخدام رمز دعم له، أيهما أسبق.',
  'support.toast_copied': 'تم نسخ رمز الطلب',
  'support.sessions_title': 'جلسات الدعم النشطة',
  'support.no_sessions': 'لا توجد جلسات دعم مفتوحة على هذا الخادم.',
  'support.requests_title': 'طلبات الدعم المفتوحة',
  'support.col_org': 'المؤسسة',
  'support.col_first_used': 'أول استخدام',
  'support.not_yet_used': 'لم يُستخدم بعد',
  'support.revoke': 'إنهاء الجلسة',
  'support.toast_revoked': 'انتهت جلسة الدعم',
  'support.issue_title': 'إصدار رمز دعم',
  'support.issue_desc': 'الصق رمز الطلب الذي أرسله العميل. لا يعمل الرمز إلا على الخادم الذي أنشأه، ولمرة واحدة، وللساعات المحددة أدناه.',
  'support.issue_code': 'رمز طلب العميل',
  'support.issue_org': 'العميل',
  'support.issue_org_placeholder': 'اسم المؤسسة (يظهر للعميل)',
  'support.issue_reason_placeholder': 'رقم التذكرة أو ما تعمل عليه',
  'support.issue_btn': 'توقيع الرمز',
  'support.issue_result': 'رمز الدعم، الصقه في صفحة دخول العميل ضمن "وصول الدعم الفني":',
  'support.issue_code_required': 'رمز طلب العميل مطلوب',

  // ---- sv ----
  'sv.title': 'التحقق من الشاشة',
  'sv.state.verified': 'تم التحقق',
  'sv.state.frozen': 'متجمدة',
  'sv.state.unexpected': 'محتوى غير متوقع',
  'sv.state.panel_off': 'الشاشة مطفأة',
  'sv.state.panel_off_scheduled': 'الشاشة مطفأة (حسب الجدول)',
  'sv.plain.blank': 'تعرض شاشة فارغة',
  'sv.plain.frozen': 'يبدو أن الصورة متوقفة',
  'sv.plain.unexpected': 'لا تعرض ما يجب عرضه',
  'sv.plain.panel_off': 'الشاشة مطفأة',
  'sv.plain.asleep': 'نائمة (حسب الجدول)',
  'sv.explain.verified': 'أظهرت آخر لقطة ما يجب أن تعرضه هذه الشاشة.',
  'sv.explain.blank': 'الشاشة متصلة لكن لقطاتها تُظهر صورة فارغة بلون واحد.',
  'sv.explain.frozen': 'لم تتغير الصورة لمدة أطول من أي عنصر في قائمة تشغيلها.',
  'sv.explain.unexpected': 'لا تشبه اللقطة الصورة التي تقول هذه الشاشة إنها تعرضها.',
  'sv.explain.panel_off': 'يُبلغ المشغّل أن الشاشة نفسها مطفأة أو في وضع الاستعداد.',
  'sv.explain.unknown': 'لم يُفحص شيء حديثًا، فلا توجد نتيجة بعد.',
  'sv.reason.disabled': 'التحقق متوقف في مساحة العمل هذه.',
  'sv.reason.no_capture': 'لا يستطيع هذا المشغّل التقاط لقطات للشاشة.',
  'sv.reason.no_frames': 'لم تُفحص أي لقطة بعد.',
  'sv.reason.stale': 'لم تُفحص حديثًا.',
  'sv.reason.privacy': 'كان زائر يستخدم صفحة تفاعلية، فأرسل المشغّل لقطة فارغة للخصوصية.',
  'sv.reason.placeholder': 'تعذّر على المشغّل التقاط محتواه (كالفيديو على طبقة مستقلة في الجهاز).',
  'sv.reason.invalid': 'تعذّرت قراءة آخر لقطة.',
  'sv.reason.unknown': 'لا نتيجة من آخر لقطة.',
  'sv.since': 'منذ {when}',
  'sv.last_check': 'آخر فحص {when}',
  'sv.ago_now': 'الآن',
  'sv.ongoing': 'مستمرة',
  'sv.incident_when': '{when}، {mins} د',
  'sv.resolved.recovered': 'عادت إلى طبيعتها',
  'sv.resolved.changed': 'تحولت إلى مشكلة أخرى',
  'sv.resolved.offline': 'انقطع اتصال الشاشة',
  'sv.resolved.scheduled': 'بدأ وقت النوم المجدول',
  'sv.panel.not_reporting': 'لا تُبلغ عن حالتها',
  'sv.panel.power_on': 'تعمل',
  'sv.panel.power_standby': 'استعداد',
  'sv.panel.input': 'المدخل {input}',
  'sv.panel.source_cec': 'عبر HDMI-CEC',
  'sv.panel.source_rs232': 'عبر RS-232',
  'sv.panel.source_ddc': 'عبر DDC/CI',
  'sv.panel.source_os': 'من نظام تشغيل المشغّل',
  'sv.panel.source_vendor': 'عبر واجهة الشركة المصنّعة للشاشة',
  'sv.panel.source_panel': 'من الشاشة نفسها',
  'sv.check_requested': 'تم طلب لقطة. تظهر النتيجة هنا خلال بضع ثوانٍ.',
  'sv.no_incidents': 'لم تُسجَّل مشكلات في الشاشة.',
  'sv.history': 'آخر مشكلات الشاشة',
  'sv.saved': 'تم حفظ إعدادات التحقق من الشاشة',
  'sv.intro': 'يفحص اللقطات التي ترسلها شاشاتك بحثًا عن صورة فارغة أو متجمدة أو محتوى خاطئ أو شاشة مطفأة. لا تُحتسب المشكلة إلا إذا استمرت، وتزول تلقائيًا عند عودة الشاشة إلى طبيعتها.',
  'sv.f.cadence': 'طلب لقطة من كل شاشة',
  'sv.f.cadence_off': 'أبدًا (فحص اللقطات الملتقطة فقط)',
  'sv.f.cadence_every': 'كل {n} من الدقائق',
  'sv.f.sensitivity': 'الحساسية',
  'sv.f.sens_low': 'منخفضة (عند التأكد فقط)',
  'sv.f.sens_normal': 'عادية',
  'sv.f.sens_high': 'عالية (تكتشف أكثر، مع إنذارات خاطئة أكثر)',
  'sv.f.persist': 'يجب أن تستمر المشكلة (بالدقائق)',
  'sv.f.alert_checks': 'إرسال تنبيهات عن',
  'sv.f.channels': 'قنوات التنبيه التي تستقبل مشكلات الشاشة: {n} من {total}.',
  'sv.f.no_channels': 'لا توجد قناة تنبيه تستقبل مشكلات الشاشة بعد. عدّل قناة أدناه وحدد "شاشة متصلة لكن تظهر عليها مشكلة".',
  'sv.f.privacy': 'لا تُحفظ صور إضافية: تُعامل لقطات التحقق كأي لقطة أخرى (الأحدث فقط لكل شاشة)، وتُحفظ للمشكلات قياسات لا صور.',
  'sv.f.admin_only': 'لا يغيّر هذه الإعدادات إلا مسؤول مساحة العمل.',

  // ---- translate ----
  'translate.title': 'الترجمة',
  'translate.translate_btn': 'الترجمة',
  'translate.subtitle': 'اعرض لافتاتك بأكثر من لغة. يراجع شخص كل ترجمة قبل وصولها إلى أي شاشة.',
  'translate.decks': 'اللافتات والعروض',
  'translate.no_decks': 'لا توجد لافتات أو عروض بعد. أنشئ لافتة أولًا.',
  'translate.none_yet': 'غير مترجمة',
  'translate.review': 'مراجعة',
  'translate.dialog_title': 'ترجمة "{name}"',
  'translate.dialog_lead': 'اختر اللغات. تبقى الأسماء والأسعار والروابط والعناصر النائبة كما هي.',
  'translate.other_code': 'لغة أخرى (الرمز، مثل pt-BR)',
  'translate.pick_lang': 'اختر لغة واحدة على الأقل.',
  'translate.working': 'جارٍ الترجمة… قد يستغرق ذلك دقيقة.',
  'translate.failed': 'لم تنجح العملية. حاول من جديد.',
  'translate.load_failed': 'تعذّر تحميل لافتاتك.',
  'translate.some_failed': 'تعذّرت الترجمة إلى بعض اللغات: {langs}',
  'translate.review_title': 'مراجعة ترجمات "{name}"',
  'translate.review_lead': 'اقرأ كل سطر وصحّح الخطأ. وافق على اللغة لتصبح متاحة للشاشات.',
  'translate.original': 'الأصل',
  'translate.screen_original': 'الأصل',
  'translate.translation': 'الترجمة',
  'translate.status.draft': 'تحتاج إلى مراجعة',
  'translate.status.approved': 'تمت الموافقة عليها',
  'translate.stale': 'تغيّر الأصل منذ هذه الترجمة. ترجمه من جديد لتحديثها.',
  'translate.stale_short': 'تغيّر الأصل',
  'translate.unpublished': 'انشر العرض (أو ضع اللافتة على شاشة) قبل أن تتمكن الشاشات من عرض هذه اللغة.',
  'translate.note.kept_original': 'بقي بالأصل: أسقط الذكاء الاصطناعي عنصرًا نائبًا. ترجم هذا يدويًا.',
  'translate.note.numbers_changed': 'تحقق من الأرقام.',
  'translate.note.lines_changed': 'تحقق من فواصل الأسطر.',
  'translate.note.check': 'تحقق من هذا السطر.',
  'translate.saved': 'تم الحفظ. وافق عليها لاستخدامها على الشاشات.',
  'translate.approve': 'الموافقة والاستخدام على الشاشات',
  'translate.approved_btn': 'الموافقة من جديد',
  'translate.approved_toast': '‏{lang} جاهزة للشاشات.',
  'translate.delete_confirm': 'هل تريد حذف ترجمة {lang}؟',
  'translate.screens': 'اللغة على كل شاشة',
  'translate.screens_hint': 'يمكن للشاشة عرض لغة واحدة أو التناوب: تلي كل لافتة مترجمة ترجماتُها.',
  'translate.no_approved': 'وافق على ترجمة أولًا، ثم اختر لغة لكل شاشة هنا.',
  'translate.screen_rotate_one': 'التناوب: الأصل وترجمة واحدة',
  'translate.screen_rotate_other': 'التناوب: الأصل و{n} ترجمة',
  'translate.screen_rotate_two': 'التناوب: الأصل وترجمتان',
  'translate.screen_rotate_few': 'التناوب: الأصل و{n} ترجمات',
  'translate.screen_saved': 'تم تحديث {name}.',

  // ---- trial ----
  'trial.banner.active_one': 'تجربة {plan}: بقي يوم واحد. كل الميزات متاحة أثناء التجربة.',
  'trial.banner.active_other': 'تجربة {plan}: بقي {n} يوم. كل الميزات متاحة أثناء التجربة.',
  'trial.banner.active_two': 'تجربة {plan}: بقي يومان. كل الميزات متاحة أثناء التجربة.',
  'trial.banner.active_few': 'تجربة {plan}: بقيت {n} أيام. كل الميزات متاحة أثناء التجربة.',
  'trial.banner.active_many': 'تجربة {plan}: بقي {n} يومًا. كل الميزات متاحة أثناء التجربة.',
  'trial.banner.ending_one': 'تنتهي تجربة {plan} غدًا. اختر خطة لتستمر كل شاشاتك في العمل، ويبقى محتواك في كل الأحوال.',
  'trial.banner.ending_other': 'تنتهي تجربة {plan} خلال {n} يوم. اختر خطة لتستمر كل شاشاتك في العمل، ويبقى محتواك في كل الأحوال.',
  'trial.banner.ending_two': 'تنتهي تجربة {plan} خلال يومين. اختر خطة لتستمر كل شاشاتك في العمل، ويبقى محتواك في كل الأحوال.',
  'trial.banner.ending_few': 'تنتهي تجربة {plan} خلال {n} أيام. اختر خطة لتستمر كل شاشاتك في العمل، ويبقى محتواك في كل الأحوال.',
  'trial.banner.ending_many': 'تنتهي تجربة {plan} خلال {n} يومًا. اختر خطة لتستمر كل شاشاتك في العمل، ويبقى محتواك في كل الأحوال.',
  'trial.banner.ended': 'انتهت تجربة {plan}. لم يُحذف شيء، والشاشات الزائدة على الخطة المجانية متوقفة مؤقتًا حتى تختار خطة.',
  'trial.banner.cta_active': 'عرض الخطط',

  // ---- upgrade ----
  'upgrade.cta_plans': 'عرض الخطط',

  // ---- trial ----
  'trial.banner.cta_ending': 'اختيار خطة',
  'trial.banner.cta_ended': 'إعادة شاشاتي',
  'trial.banner.dismiss': 'إخفاء اليوم',
  'trial.first_screen_one': 'أول شاشة لك تعمل الآن! أضف المزيد من الشاشات والجداول والمواقع أثناء تجربتك (بقي يوم واحد).',
  'trial.first_screen_other': 'أول شاشة لك تعمل الآن! أضف المزيد من الشاشات والجداول والمواقع أثناء تجربتك (بقي {n} يوم).',
  'trial.first_screen_two': 'أول شاشة لك تعمل الآن! أضف المزيد من الشاشات والجداول والمواقع أثناء تجربتك (بقي يومان).',
  'trial.first_screen_few': 'أول شاشة لك تعمل الآن! أضف المزيد من الشاشات والجداول والمواقع أثناء تجربتك (بقيت {n} أيام).',
  'trial.first_screen_many': 'أول شاشة لك تعمل الآن! أضف المزيد من الشاشات والجداول والمواقع أثناء تجربتك (بقي {n} يومًا).',
  'trial.first_screen_cta': 'ما تشمله الخطط',

  // ---- upgrade ----
  'upgrade.device.title': 'بلغت أقصى عدد شاشات في خطة {plan} ({n})',
  'upgrade.device.lead': 'لافتاتك تنمو. لإضافة هذه الشاشة انتقل إلى خطة تتسع لها، وتستمر كل شاشاتك الحالية في العرض.',
  'upgrade.device.lead_trial_ended': 'انتهت تجربتك فعاد حد الخطة المجانية. لم يُحذف شيء: اختر خطة لتعود كل شاشة كما تركتها تمامًا.',
  'upgrade.device.b1': 'أدر كل مواقعك من لوحة تحكم واحدة',
  'upgrade.device.b2': 'انشر جدولًا أو حملة على كل الشاشات دفعة واحدة',
  'upgrade.device.b3': 'اعرف الشاشات المتصلة وما عرضته كل منها',
  'upgrade.trial_screen.title': 'سبق أن حصلت هذه الشاشة على تجربة مجانية',
  'upgrade.trial_screen.lead': 'تحصل كل شاشة على تجربة مجانية واحدة، وقد استُخدمت تجربة هذه الشاشة على حساب آخر. اختر خطة لإضافتها، وتستمر كل شاشاتك الحالية في العرض.',
  'upgrade.trial_screen.b3': 'إذا كانت هذه الشاشة جديدة عليك فتواصل مع الدعم وسنحل الأمر',
  'upgrade.offer': 'تمنحك {plan} ‏{what} بسعر {price}/شهر.',
  'upgrade.offer_feature': 'تشملها خطة {plan}، ابتداءً من {price}/شهر.',
  'upgrade.storage.title': 'مكتبتك ممتلئة ({size} في {plan})',
  'upgrade.storage.lead': 'يستمر عرض كل ما رفعته. لإضافة المزيد أخلِ بعض المساحة أو انتقل إلى خطة أكبر.',
  'upgrade.storage.b1': 'متسع للفيديو عالي الدقة ومجموعات الصور الكاملة',
  'upgrade.storage.b2': 'أبقِ حملاتك الموسمية جاهزة دون حذف القديمة',
  'upgrade.storage.manage': 'إدارة المحتوى',
  'upgrade.feature.remote_url.title': 'الوسائط من رابط ضمن خطة {plan}',
  'upgrade.feature.remote_url.lead': 'اعرض الصور والفيديوهات مباشرة من مكانها، دون رفع أو نسخ تحتاج إلى مزامنة.',
  'upgrade.feature.remote_url.b1': 'استخدم ملفات من موقعك أو CDN أو التخزين السحابي',
  'upgrade.feature.remote_url.b2': 'حدّث الملف هناك فتعرض كل الشاشات النسخة الجديدة',
  'upgrade.feature.remote_url.b3': 'وسائط كبيرة دون استهلاك مساحتك',
  'upgrade.reassure': 'اشتراك شهري يمكن إلغاؤه في أي وقت. لا تُحذف شاشاتك ومحتواك أبدًا بسبب تغيير الخطة.',
  'upgrade.cta_plan': 'الترقية إلى {plan}',
  'upgrade.locked_pill': '{plan}',
  'upgrade.locked_tip': 'مشمولة في {plan} والخطط الأعلى',

  // ---- whatsnew ----
  'whatsnew.title': 'الجديد في {version}',
  'whatsnew.dismiss': 'إخفاء',
  'whatsnew.full_notes': 'الملاحظات الكاملة',
  'whatsnew.history_title': 'الجديد',
  'whatsnew.version_line': '{version}: {date}',
  'whatsnew.version_current': '{version}: {date} (قيد التشغيل)',
  'whatsnew.type_security': 'تحديث أمني',
  'whatsnew.type_community_gift': 'هدية للمجتمع',
  'whatsnew.availability': 'التوفر:',
  'whatsnew.learn_more': 'معرفة المزيد',
  'whatsnew.also_new': 'أيضًا في هذا الإصدار',
  'wall.toast.left_groups': "الشاشات في جدار الفيديو لا تنتمي إلى أي مجموعة. غادرت: {groups}",
};
