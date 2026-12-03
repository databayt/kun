import type { Reference } from "./contract";

/** Outside GitHub repos the engine leans on. Served as-is by GET /api/machine/repos. */
const ref = (repo: string, en: string, ar: string): Reference => ({
  repo,
  url: `https://github.com/${repo}`,
  note: { en, ar },
});

export const REFERENCES: Reference[] = [
  // method / practice
  ref("bmad-code-org/BMAD-METHOD", "Agent-driven development method we borrow from", "منهجية للتطوير بالوكلاء نستفيد منها"),
  ref("github/spec-kit", "Spec-driven development; the source of our clarify step", "التطوير المبني على المواصفات، ومنه خطوة التوضيح"),
  // agent skills & tools
  ref("vercel-labs/agent-skills", "Reference skill set; our React performance rules come from it", "مجموعة مهارات مرجعية، ومنها قواعد أداء React"),
  ref("vercel-labs/skills", "npx skills: the install path for harnesses beyond Claude Code", "أداة تثبيت المهارات لبيئات غير Claude Code"),
  ref("anthropics/claude-code", "Claude Code itself; its changelog drives our sync", "Claude Code نفسه، وسجل تغييراته يوجّه مزامنتنا"),
  ref("nousresearch/hermes-agent", "Hermes, the chat-app agent gateway", "Hermes، بوابة الوكيل عبر تطبيقات المحادثة"),
  ref("morluto/rea", "REA: inspects software without source, for teardowns", "REA: يفحص البرمجيات دون شيفرتها، للتحليل العكسي"),
  ref("diwenne/openreply", "Open-source comment-to-DM automation, studied for social capture", "أتمتة الرد على التعليقات برسائل خاصة، درسناها لالتقاط التفاعل"),
  // media
  ref("heygen-com/hyperframes", "HTML rendered to video; motion graphics and captions", "تحويل HTML إلى فيديو للرسوم المتحركة والترجمة"),
  ref("browser-use/video-use", "Edits real footage by conversation: cuts, grade, subtitles", "تحرير اللقطات الحقيقية بالمحادثة: قص وتلوين وترجمة"),
  ref("storytold/filmcraft", "Free command-driven video editor behind our edit lane", "محرر فيديو مجاني بالأوامر خلف مسار المونتاج لدينا"),
  ref("ahujasid/blender-mcp", "MCP bridge that drives Blender for 3D scenes", "جسر MCP لتشغيل Blender وبناء المشاهد ثلاثية الأبعاد"),
  ref("samuelgursky/davinci-resolve-mcp", "DaVinci Resolve MCP for grading and finishing", "MCP لبرنامج DaVinci Resolve للتلوين والإنهاء"),
  ref("runwayml/skills", "Runway skills for generated video", "مهارات Runway لتوليد الفيديو"),
  ref("elevenlabs/skills", "ElevenLabs skills for Arabic and English voice", "مهارات ElevenLabs للصوت بالعربية والإنجليزية"),
  ref("MiniMax-AI/MiniMax-MCP", "Official MiniMax MCP for voice, image and video", "MCP الرسمي من MiniMax للصوت والصورة والفيديو"),
  ref("GoogleCloudPlatform/genmedia-creative-studio", "Google MCP servers for Veo, Imagen, Lyria and Chirp", "خوادم MCP من Google لـ Veo وImagen وLyria وChirp"),
  // scraping / outreach
  ref("D4Vinci/Scrapling", "Anonymous scraping: rendering, adaptive selectors, crawls", "كشط الويب دون تسجيل دخول مع أدوات تصيير وزحف"),
  ref("Panniantong/Agent-Reach", "Logged-in social reach across Facebook and Instagram", "الوصول إلى المنصات الاجتماعية بحساب مسجَّل مثل فيسبوك وإنستغرام"),
  ref("cheaper-inference/OmniRoute", "Token-pool router under our free lane", "موجّه مجمّع الرموز تحت المسار المجاني"),
  // stack / UI
  ref("shadcn-ui/ui", "The component and registry model our patterns follow", "نموذج المكونات والسجل الذي تتبعه أنماطنا"),
  ref("radix-ui/primitives", "Accessible UI primitives under shadcn", "عناصر واجهة سهلة الوصول تقوم عليها shadcn"),
  ref("twentyhq/twenty", "The open-source CRM we self-host", "نظام إدارة العملاء مفتوح المصدر الذي نستضيفه"),
  ref("prisma/prisma", "The ORM for our databases", "أداة ORM لقواعد بياناتنا"),
  ref("greensock/GSAP", "Animation library we watch for releases", "مكتبة الحركة التي نتابع إصداراتها"),
  // platform
  ref("opennextjs/opennextjs-cloudflare", "Adapter that runs Next.js on Cloudflare Workers", "محوّل لتشغيل Next.js على Cloudflare Workers"),
  ref("cloudflare/vinext", "Cloudflare's Next.js-on-Vite reimplementation, on our watch list", "إعادة تنفيذ Next.js على Vite من Cloudflare، ضمن قائمة المتابعة"),
  ref("cloudflare/workers-sdk", "Wrangler and the Workers toolchain we deploy with", "Wrangler وأدوات Workers التي ننشر بها"),
];
