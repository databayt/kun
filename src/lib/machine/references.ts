import type { Reference, ReferenceGroup, ReferenceProduct } from "./contract";

/**
 * Outside GitHub repos the engine leans on, by shelf. Served as-is by GET /api/machine/repos, which the Repos tab of
 * the desktop app draws. Only what we really use or learned from, with the reason; the longer reading list of each
 * department is in its pack.
 */
const shelf = (group: ReferenceGroup, rows: [repo: string, en: string, ar: string][]): Reference[] =>
  rows.map(([repo, en, ar]) => ({ repo, url: `https://github.com/${repo}`, note: { en, ar }, group }));

export const REFERENCES: Reference[] = [
  // computer use and voice
  ...shelf("computer", [
    ["walidboulanouar/freefall", "Main reference for Kun's computer use: short commands that run as they are written, the talk key, the safety words", "المرجع الأول لاستخدام كُن للحاسوب: أوامر قصيرة تُنفَّذ فور كتابتها، ومفتاح التحدث، وكلمات الأمان"],
    ["lymvista/DeskDive", "How the same thing is done in Rust: a native pill, microphone and input listeners", "كيف يُبنى ذلك بلغة Rust: شريط أصلي وميكروفون ومستمعات للإدخال"],
    ["deepseek-ai/deepseek-harness", "Sends only what changed on screen, and refuses a click after a window is resized", "يرسل ما تغيّر على الشاشة فقط، ويرفض النقر بعد تغيير حجم النافذة"],
    ["openai/codex", "The app server behind Kun's ChatGPT planner", "الخادم الذي يقوم عليه مخطِّط ChatGPT في كُن"],
    ["ggml-org/whisper.cpp", "Speech to text on the person's own computer; nothing leaves it", "تحويل الكلام إلى نص على جهاز الشخص نفسه دون أن يغادره شيء"],
    ["SYSTRAN/faster-whisper", "Quicker Whisper on a processor, for computers that are not Apple's", "نسخة أسرع من Whisper على المعالج للأجهزة غير أجهزة Apple"],
    ["m-bain/whisperX", "Word-by-word timing for captions", "توقيت كل كلمة للترجمة المكتوبة"],
    ["resemble-ai/chatterbox", "Narration made on our own machine, in one consented voice", "تعليق صوتي يُولَّد على أجهزتنا بصوت واحد بموافقة صاحبه"],
    ["RustAudio/cpal", "The microphone in Rust, so the talk key works while Kun is hidden", "الميكروفون بلغة Rust، ليعمل مفتاح التحدث وكُن مخفي"],
    ["madsmtm/objc2", "Apple's own screen, window and accessibility calls from Rust", "استدعاء واجهات Apple للشاشة والنوافذ وإمكانية الوصول من Rust"],
    ["simular-ai/Agent-S", "An open agent that works a computer through its screen; we study how it plans", "وكيل مفتوح يشغّل الحاسوب من خلال شاشته، ندرس طريقته في التخطيط"],
    ["xlang-ai/OpenCUA", "Open computer-use models and the data they learned from", "نماذج مفتوحة لاستخدام الحاسوب مع البيانات التي تعلّمت منها"],
    ["bytedance/UI-TARS-desktop", "A desktop agent driven by a model that reads the screen", "وكيل لسطح المكتب يقوده نموذج يقرأ الشاشة"],
    ["trycua/cua", "Sandboxes and tests where computer-use agents can act safely", "بيئات معزولة واختبارات يعمل فيها وكلاء الحاسوب بأمان"],
    ["xlang-ai/OSWorld", "The standard test of computer use, for measuring ours", "الاختبار المعتمد لاستخدام الحاسوب، لنقيس به ما لدينا"],
    ["microsoft/UFO", "A Windows desktop agent; a guide for our Windows computers", "وكيل لسطح مكتب Windows، دليل لنا في أجهزة Windows"],
    ["pipecat-ai/pipecat", "A voice agent pipeline that shows how the parts of live talk connect", "مسار لبناء وكلاء الصوت يبيّن كيف تتصل أجزاء المحادثة المباشرة"],
    ["pipecat-ai/smart-turn", "Tells when a speaker has finished; Kun already runs this model", "يعرف متى انتهى المتحدث من كلامه، وكُن يشغّل هذا النموذج بالفعل"],
    ["livekit/agents", "A framework for realtime voice agents, to compare with our live voice", "إطار لوكلاء الصوت الفوريين، نقارن به المحادثة الصوتية لدينا"],
    ["kyutai-labs/unmute", "Gives a text model ears and a voice; an open way to do live talk", "يمنح النموذج النصي أذنًا وصوتًا، طريقة مفتوحة للمحادثة المباشرة"],
    ["cjpais/Handy", "Push-to-talk dictation that stays on the computer; a model for ours", "إملاء بمفتاح التحدث يبقى على الجهاز، نموذج لما نبنيه"],
    ["k2-fsa/sherpa-onnx", "Speech recognition and voices that run on the device", "التعرّف على الكلام وتوليد الصوت على الجهاز نفسه"],
    ["FluidInference/FluidAudio", "Fast speech models on Apple chips, for our Mac app", "نماذج كلام سريعة على شرائح Apple، لتطبيقنا على Mac"],
    ["snakers4/silero-vad", "Detects when someone is speaking; Kun already uses it", "يكتشف متى يتكلم أحد، وكُن يستخدمه بالفعل"],
    ["anthropics/claude-quickstarts", "Claude's starter projects, including the computer-use demo", "مشاريع Claude التمهيدية، ومنها العرض التجريبي لاستخدام الحاسوب"],
  ]),
  // methods, agents and tools
  ...shelf("agents", [
    ["bmad-code-org/BMAD-METHOD", "Agent-driven development method we borrow from", "منهجية للتطوير بالوكلاء نستفيد منها"],
    ["github/spec-kit", "Spec-driven development; the source of our clarify step", "التطوير المبني على المواصفات، ومنه خطوة التوضيح"],
    ["vercel-labs/agent-skills", "Reference skill set; our React performance rules come from it", "مجموعة مهارات مرجعية، ومنها قواعد أداء React"],
    ["vercel-labs/skills", "npx skills: the install path for harnesses beyond Claude Code", "أداة تثبيت المهارات لبيئات غير Claude Code"],
    ["anthropics/claude-code", "Claude Code itself; its changelog drives our sync", "Claude Code نفسه، وسجل تغييراته يوجّه مزامنتنا"],
    ["nousresearch/hermes-agent", "Hermes, the chat-app agent gateway", "Hermes، بوابة الوكيل عبر تطبيقات المحادثة"],
    ["anomalyco/opencode", "The open coding agent on our free lane", "وكيل البرمجة المفتوح على مسارنا المجاني"],
    ["cheaper-inference/OmniRoute", "Token-pool router under our free lane", "موجّه مجمّع الرموز تحت المسار المجاني"],
    ["morluto/rea", "REA: inspects software without source, for teardowns", "REA: يفحص البرمجيات دون شيفرتها، للتحليل العكسي"],
    ["D4Vinci/Scrapling", "Anonymous scraping: rendering, adaptive selectors, crawls", "كشط الويب دون تسجيل دخول مع أدوات تصيير وزحف"],
    ["Panniantong/Agent-Reach", "Logged-in social reach across Facebook and Instagram", "الوصول إلى المنصات الاجتماعية بحساب مسجَّل مثل فيسبوك وإنستغرام"],
    ["microsoft/markitdown", "Turns PDFs, Office files and pages into Markdown", "يحوّل ملفات PDF وOffice والصفحات إلى Markdown"],
    ["cloudflare/skills", "Cloudflare's own agent skills", "مهارات الوكلاء من Cloudflare نفسها"],
    ["basecamp/handbook", "How a small software company writes its own structure down", "كيف توثّق شركة برمجيات صغيرة هيكلها"],
    ["PostHog/posthog.com", "A company handbook kept in the open, beside the website", "دليل شركة مفتوح للجميع بجانب موقعها"],
  ]),
  // what the products are built on
  ...shelf("stack", [
    ["shadcn-ui/ui", "The component and registry model our patterns follow", "نموذج المكونات والسجل الذي تتبعه أنماطنا"],
    ["radix-ui/primitives", "Accessible UI primitives under shadcn", "عناصر واجهة سهلة الوصول تقوم عليها shadcn"],
    ["tauri-apps/tauri", "The shell of Kun's desktop app", "الهيكل الذي يقوم عليه تطبيق كُن لسطح المكتب"],
    ["vercel/next.js", "The framework of every product's interface", "إطار العمل لواجهات كل منتجاتنا"],
    ["tailwindlabs/tailwindcss", "The styling of every product", "تنسيق واجهات كل منتجاتنا"],
    ["ueberdosis/tiptap", "The editor behind the message and note composer", "المحرّر خلف كتابة الرسائل والملاحظات"],
    ["UCSLabs/mailcraft", "The mail, calendar and contacts engine behind Messages", "محرّك البريد والتقويم وجهات الاتصال خلف الرسائل"],
    ["Aleph-Alpha/ts-rs", "Writes the app's TypeScript types from its Rust ones", "يكتب أنواع TypeScript في التطبيق من أنواع Rust"],
    ["wolfgarbe/SymSpell", "The method behind Kun's spelling check", "الطريقة التي يقوم عليها التدقيق الإملائي في كُن"],
    ["fuma-nama/fumadocs", "The framework of our docs site", "إطار موقع التوثيق لدينا"],
    ["prisma/prisma", "The ORM for our databases", "أداة ORM لقواعد بياناتنا"],
    ["greensock/GSAP", "Animation library we watch for releases", "مكتبة الحركة التي نتابع إصداراتها"],
    ["opennextjs/opennextjs-cloudflare", "Adapter that runs Next.js on Cloudflare Workers", "محوّل لتشغيل Next.js على Cloudflare Workers"],
    ["cloudflare/vinext", "Cloudflare's Next.js-on-Vite reimplementation, on our watch list", "إعادة تنفيذ Next.js على Vite من Cloudflare، ضمن قائمة المتابعة"],
    ["cloudflare/workers-sdk", "Wrangler and the Workers toolchain we deploy with", "Wrangler وأدوات Workers التي ننشر بها"],
    ["google/fonts", "Arabic typefaces with licences we can ship", "خطوط عربية برخص تسمح لنا باستخدامها"],
  ]),
  // video and pictures
  ...shelf("media", [
    ["heygen-com/hyperframes", "HTML rendered to video; motion graphics and captions", "تحويل HTML إلى فيديو للرسوم المتحركة والترجمة"],
    ["browser-use/video-use", "Edits real footage by conversation: cuts, grade, subtitles", "تحرير اللقطات الحقيقية بالمحادثة: قص وتلوين وترجمة"],
    ["storytold/filmcraft", "Free command-driven video editor behind our edit lane", "محرر فيديو مجاني بالأوامر خلف مسار المونتاج لدينا"],
    ["storytold/photocraft", "Free picture editor with layers and real PSD files, driven by command", "محرر صور مجاني بالطبقات وملفات PSD حقيقية، يعمل بالأوامر"],
    ["storytold/soundcraft", "Free audio editor for mixing voice, music and effects by command", "محرر صوت مجاني لمزج الصوت والموسيقى والمؤثرات بالأوامر"],
    ["storytold/effectcraft", "Free motion graphics and compositing editor, driven by command", "محرر مجاني للرسوم المتحركة والتركيب، يعمل بالأوامر"],
    ["storytold/artcraft", "A studio app for generated pictures and scenes", "تطبيق استوديو لتوليد الصور والمشاهد"],
    ["blender/blender", "3D scenes and flythroughs, rendered without a window", "مشاهد وجولات ثلاثية الأبعاد تُنتج دون نافذة"],
    ["ahujasid/blender-mcp", "MCP bridge that drives Blender for 3D scenes", "جسر MCP لتشغيل Blender وبناء المشاهد ثلاثية الأبعاد"],
    ["samuelgursky/davinci-resolve-mcp", "DaVinci Resolve MCP for grading and finishing", "MCP لبرنامج DaVinci Resolve للتلوين والإنهاء"],
    ["runwayml/skills", "Runway skills for generated video", "مهارات Runway لتوليد الفيديو"],
    ["elevenlabs/skills", "ElevenLabs skills for Arabic and English voice", "مهارات ElevenLabs للصوت بالعربية والإنجليزية"],
    ["MiniMax-AI/MiniMax-MCP", "Official MiniMax MCP for voice, image and video", "MCP الرسمي من MiniMax للصوت والصورة والفيديو"],
    ["GoogleCloudPlatform/genmedia-creative-studio", "Google MCP servers for Veo, Imagen, Lyria and Chirp", "خوادم MCP من Google لـ Veo وImagen وLyria وChirp"],
    ["FFmpeg/FFmpeg", "Every encode, trim and loudness fix", "كل ترميز وقص وضبط لمستوى الصوت"],
    ["WyattBlue/auto-editor", "Cuts silence from talking footage as a first pass", "يقص الصمت من لقطات الحديث كخطوة أولى"],
    ["motion-canvas/motion-canvas", "Motion written as code, a reference for diagrams", "حركة تُكتب كشيفرة، مرجع للرسوم التوضيحية"],
    ["vercel/satori", "Draws HTML as a picture, for cards and link previews", "يرسم HTML كصورة للبطاقات ومعاينات الروابط"],
  ]),
  // marketing and sales
  ...shelf("growth", [
    ["twentyhq/twenty", "The open-source CRM we self-host", "نظام إدارة العملاء مفتوح المصدر الذي نستضيفه"],
    ["gitroomhq/postiz-app", "Schedules posts to many channels; a reference for our publish queue", "جدولة المنشورات لقنوات عدة؛ مرجع لطابور النشر لدينا"],
    ["wondelai/skills", "Marketing books as agent skills; read for ideas", "كتب التسويق كمهارات للوكلاء؛ نقرؤها للأفكار"],
    ["diwenne/openreply", "Open-source comment-to-DM automation, studied for social capture", "أتمتة الرد على التعليقات برسائل خاصة، درسناها لالتقاط التفاعل"],
    ["n8n-io/n8n", "Joins one tool's event to another's action", "يربط حدثًا في أداة بفعل في أخرى"],
    ["calcom/cal.diy", "Lets a principal pick a demo slot from a link", "يتيح للمدير اختيار موعد العرض من رابط"],
    ["dubinc/dub.link", "Short links that count clicks for each channel", "روابط قصيرة تحسب النقرات لكل قناة"],
    ["knadh/listmonk", "A newsletter engine we can host ourselves", "محرّك نشرات بريدية نستضيفه بأنفسنا"],
    ["docusealco/docuseal", "A contract signed from a phone, without printing", "توقيع العقد من الهاتف دون طباعة"],
    ["papermark/papermark", "A proposal as a link that shows who opened it", "عرض على شكل رابط يبيّن من فتحه"],
    ["umami-software/umami", "Light website numbers that respect privacy", "إحصاءات خفيفة للموقع تحترم الخصوصية"],
  ]),
  // support and health
  ...shelf("support", [
    ["chatwoot/chatwoot", "One shared inbox with WhatsApp, a model for our support desk", "صندوق مشترك مع واتساب، نموذج لمكتب الدعم لدينا"],
    ["frappe/helpdesk", "How a solved case becomes a help article", "كيف تتحول الحالة المحلولة إلى مقال مساعدة"],
    ["zammad/zammad", "Tickets with promised answer times", "تذاكر بأوقات رد متفق عليها"],
    ["louislam/uptime-kuma", "Tells us a school's site is down before the school does", "يخبرنا بتوقف موقع المدرسة قبل أن تخبرنا"],
    ["getsentry/sentry", "Turns “the page does not open” into an error we can fix", "يحوّل «الصفحة لا تفتح» إلى خطأ يمكن إصلاحه"],
  ]),
];

const product = (group: ReferenceGroup, name: string, url: string, en: string, ar: string): ReferenceProduct => ({
  name,
  url,
  note: { en, ar },
  group,
});

/** Products and models with no repo to point at; each links to its official page. */
export const PRODUCTS: ReferenceProduct[] = [
  product("computer", "ChatGPT voice", "https://help.openai.com/en/articles/20001274-chatgpt-voice",
    "Talks speech to speech and controls the desktop; the bar for our live voice",
    "يحادثك صوتًا بصوت ويتحكم في سطح المكتب، وهو المستوى الذي نقيس به صوتنا المباشر"),
  product("computer", "Claude voice", "https://support.claude.com/en/articles/11101966-use-voice-mode",
    "Talks turn by turn on Opus or Sonnet; we compare our voice with it",
    "يحادثك بالتناوب على Opus أو Sonnet، ونقارن به صوتنا"),
  product("computer", "Jais-ASR", "https://ifm.ai/blog/jais-asr/",
    "Open Arabic speech model that covers Sudanese; about 12 GB, too big for our laptops",
    "نموذج مفتوح للكلام العربي يشمل السودانية، حجمه نحو 12 غيغابايت وهو كبير على حواسيبنا المحمولة"),
  product("computer", "Cohere Transcribe Arabic", "https://huggingface.co/blog/CohereLabs/cohere-transcribe-arabic-07-2026-release",
    "Open Arabic speech model; a candidate for our dictation",
    "نموذج مفتوح للكلام العربي، مرشّح للإملاء لدينا"),
  product("computer", "DeepSeek V4.1 Flash", "https://api-docs.deepseek.com/news/news261214/",
    "Open weights with computer use; we watch it, as it needs a large server",
    "أوزان مفتوحة تستخدم الحاسوب، نتابعه لأنه يحتاج إلى خادم كبير"),
];
