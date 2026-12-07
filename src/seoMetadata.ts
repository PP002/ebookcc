/**
 * Unified SEO & Internationalization Metadata Engine
 * Generates accurate self-referencing canonical URLs, bidirectional hreflang links,
 * localized meta descriptions, Open Graph, Twitter Cards, Schema.org JSON-LD,
 * strict 301 redirect resolution, real 404 detection, and full 12-language SSR HTML.
 */

export type ViewRoute = "home" | "read" | "create" | "convert" | "faq" | "billing" | "ai";

export type SupportedLanguage =
  | "en"
  | "ja"
  | "zh-hans"
  | "zh-hant"
  | "fr"
  | "es"
  | "pt"
  | "ko"
  | "de"
  | "ar"
  | "ru"
  | "it";

export const BASE_URL = "https://ebookcc.com";

export interface SEOLanguageConfig {
  code: SupportedLanguage;
  urlPrefix: string;
  hreflang: string;
  locale: string;
  name: string;
  nativeName: string;
  dir: "ltr" | "rtl";
}

export const SEO_LANGUAGES: SEOLanguageConfig[] = [
  { code: "en", urlPrefix: "", hreflang: "en", locale: "en_US", name: "English", nativeName: "English", dir: "ltr" },
  { code: "ja", urlPrefix: "/ja", hreflang: "ja", locale: "ja_JP", name: "Japanese", nativeName: "日本語", dir: "ltr" },
  { code: "zh-hans", urlPrefix: "/zh-hans", hreflang: "zh-Hans", locale: "zh_CN", name: "Simplified Chinese", nativeName: "简体中文", dir: "ltr" },
  { code: "zh-hant", urlPrefix: "/zh-hant", hreflang: "zh-Hant", locale: "zh_TW", name: "Traditional Chinese", nativeName: "繁體中文", dir: "ltr" },
  { code: "fr", urlPrefix: "/fr", hreflang: "fr", locale: "fr_FR", name: "French", nativeName: "Français", dir: "ltr" },
  { code: "es", urlPrefix: "/es", hreflang: "es", locale: "es_ES", name: "Spanish", nativeName: "Español", dir: "ltr" },
  { code: "pt", urlPrefix: "/pt", hreflang: "pt", locale: "pt_BR", name: "Portuguese", nativeName: "Português", dir: "ltr" },
  { code: "ko", urlPrefix: "/ko", hreflang: "ko", locale: "ko_KR", name: "Korean", nativeName: "한국어", dir: "ltr" },
  { code: "de", urlPrefix: "/de", hreflang: "de", locale: "de_DE", name: "German", nativeName: "Deutsch", dir: "ltr" },
  { code: "ar", urlPrefix: "/ar", hreflang: "ar", locale: "ar_SA", name: "Arabic", nativeName: "العربية", dir: "rtl" },
  { code: "ru", urlPrefix: "/ru", hreflang: "ru", locale: "ru_RU", name: "Russian", nativeName: "Русский", dir: "ltr" },
  { code: "it", urlPrefix: "/it", hreflang: "it", locale: "it_IT", name: "Italian", nativeName: "Italiano", dir: "ltr" },
];

export const SEO_TITLES: Record<SupportedLanguage, Record<ViewRoute, string>> = {
  en: {
    home: "EBookCC | Free Online Comic Creator, Manga AI Translator & E-book Converter",
    read: "Free Online Comic Reader & Manga Viewer | EBookCC Bookshelf",
    create: "Free Online Comic Maker, Manga Creator & Novel Writer | EBookCC",
    convert: "Universal E-book Converter | CBZ, CBR, PDF to EPUB Online | EBookCC",
    faq: "FAQ & Help Center | EBookCC Comic Suite & Converter Guides",
    billing: "Billing & Prepaid Credits Wallet | EBookCC",
    ai: "AI Provider Settings & Model Engines | EBookCC",
  },
  ja: {
    home: "EBookCC | 無料オンラインマンガ作成・AI翻訳・電子書籍変換スイート",
    read: "無料オンラインマンガリーダー＆本棚ビューアー | EBookCC",
    create: "無料オンラインマンガ制作＆小説エディター | EBookCC",
    convert: "高機能電子書籍コンバーター | CBZ・PDFからEPUB変換 | EBookCC",
    faq: "よくある質問とヘルプセンター | EBookCC ガイド",
    billing: "ウォレットとご利用料金 | EBookCC",
    ai: "AI プロバイダー・エンジン設定 | EBookCC",
  },
  "zh-hans": {
    home: "EBookCC | 免费在线漫画创作、AI 漫画翻译与电子书转换工具",
    read: "免费在线漫画阅读器与个人书架 | EBookCC",
    create: "免费在线漫画绘制与小说创作编辑器 | EBookCC",
    convert: "万用电子书转换器 | CBZ、PDF 转 EPUB 在线工具 | EBookCC",
    faq: "常见问题与使用指南 | EBookCC 帮助中心",
    billing: "账单与预付代币钱包 | EBookCC",
    ai: "AI 服务商与引擎设置 | EBookCC",
  },
  "zh-hant": {
    home: "EBookCC | 免費線上漫畫創作、AI 漫畫翻譯與電子書轉換工具",
    read: "免費線上漫畫閱讀器與個人書架 | EBookCC",
    create: "免費線上漫畫繪製與小說創作編輯器 | EBookCC",
    convert: "萬用電子書轉換器 | CBZ、PDF 轉 EPUB 線上工具 | EBookCC",
    faq: "常見問題與使用指南 | EBookCC 說明中心",
    billing: "帳單與預付代幣錢包 | EBookCC",
    ai: "AI 服務商與引擎設定 | EBookCC",
  },
  fr: {
    home: "EBookCC | Suite Gratuite E-book & Manga | Traducteur Manga IA",
    read: "Lecteur de Manga & BD en Ligne Gratuit | Bibliothèque EBookCC",
    create: "Créateur de BD & Manga en Ligne Gratuit | EBookCC",
    convert: "Convertisseur d'E-books Universel | CBZ, PDF vers EPUB | EBookCC",
    faq: "Centre d'Aide & FAQ | Guides EBookCC",
    billing: "Facturation & Portefeuille de Crédits | EBookCC",
    ai: "Paramètres Fournisseurs d'IA | EBookCC",
  },
  es: {
    home: "EBookCC | Suite Gratuita de E-books y Cómics | Traductor IA",
    read: "Lector de Cómics y Manga Gratis Online | Biblioteca EBookCC",
    create: "Creador de Cómics y Manga Online Gratis | EBookCC",
    convert: "Conversor Universal de E-books | CBZ, PDF a EPUB | EBookCC",
    faq: "Preguntas Frecuentes y Centro de Ayuda | EBookCC",
    billing: "Facturación y Saldo Prepago | EBookCC",
    ai: "Ajustes de Proveedores de IA | EBookCC",
  },
  pt: {
    home: "EBookCC | Suíte Gratuita de E-books e Quadrinhos | Tradutor IA",
    read: "Leitor de Mangás e Quadrinhos Online Grátis | EBookCC",
    create: "Criador de Quadrinhos e Mangás Online Grátis | EBookCC",
    convert: "Conversor Universal de E-books | CBZ, PDF para EPUB | EBookCC",
    faq: "Perguntas Frequentes & Suporte | EBookCC",
    billing: "Cobrança & Saldo Pré-pago | EBookCC",
    ai: "Configuração de Provedores de IA | EBookCC",
  },
  ko: {
    home: "EBookCC | 무료 온라인 만화 제작, AI 번역 및 전자책 변환 스위트",
    read: "무료 온라인 만화 리더 & 서재 뷰어 | EBookCC",
    create: "무료 온라인 만화 제작 & 소설 편집기 | EBookCC",
    convert: "만능 전자책 변환기 | CBZ, PDF를 EPUB으로 변환 | EBookCC",
    faq: "자주 묻는 질문 및 고객 지원 | EBookCC",
    billing: "결제 및 선불 크레딧 지갑 | EBookCC",
    ai: "AI 제공업체 및 모델 설정 | EBookCC",
  },
  de: {
    home: "EBookCC | Kostenlose E-Book & Comic Suite | KI Manga Übersetzer",
    read: "Kostenloser Online Comic & Manga Reader | EBookCC Bücherregal",
    create: "Kostenloser Online Comic Maker & Roman-Editor | EBookCC",
    convert: "Universeller E-Book Konverter | CBZ, PDF zu EPUB | EBookCC",
    faq: "Häufig gestellte Fragen & Hilfe | EBookCC",
    billing: "Abrechnung & Guthaben-Wallet | EBookCC",
    ai: "KI-Anbieter und Modell-Einstellungen | EBookCC",
  },
  ar: {
    home: "EBookCC | منصة مجانية لإنشاء وقراءة وترجمة المانجا والكتب الإلكترونية",
    read: "قارئ المانجا والقصص المصورة المجاني عبر الإنترنت | EBookCC",
    create: "صانع القصص المصورة والمانجا المجاني عبر الإنترنت | EBookCC",
    convert: "محول الكتب الإلكترونية الشامل | تحويل CBZ و PDF إلى EPUB | EBookCC",
    faq: "الأسئلة الشائعة ومركز المساعدة | EBookCC",
    billing: "الفواتير ومحفظة الرصيد المدفوع مسبقاً | EBookCC",
    ai: "إعدادات مزودي الذكاء الاصطناعي | EBookCC",
  },
  ru: {
    home: "EBookCC | Бесплатная студия комиксов, ИИ-перевод манги и конвертер EPUB",
    read: "Бесплатная читалка манги и комиксов онлайн | Полка EBookCC",
    create: "Бесплатный онлайн-конструктор комиксов и редактор новелл | EBookCC",
    convert: "Универсальный конвертер электронных книг | CBZ, PDF в EPUB | EBookCC",
    faq: "Часто задаваемые вопросы и руководство | EBookCC",
    billing: "Биллинг и предоплаченный баланс | EBookCC",
    ai: "Настройки провайдеров и моделей ИИ | EBookCC",
  },
  it: {
    home: "EBookCC | Suite Gratuita per E-book e Fumetti | Traduttore Manga IA",
    read: "Lettore di Fumetti e Manga Online Gratis | Libreria EBookCC",
    create: "Crea Fumetti e Manga Online Gratis | EBookCC",
    convert: "Convertitore Universale di E-book | Da CBZ, PDF a EPUB | EBookCC",
    faq: "Domande Frequenti e Centro Assistenza | EBookCC",
    billing: "Fatturazione e Saldo Prepagato | EBookCC",
    ai: "Impostazioni Fornitori IA | EBookCC",
  },
};

export const SEO_DESCRIPTIONS: Record<SupportedLanguage, Record<ViewRoute, string>> = {
  en: {
    home: "Free Online Comic Book & Manga Creator, AI Translator, and eBook Converter. Plan custom comic layouts, localize dialogue with high-precision AI OCR, and export Kindle-ready EPUB files.",
    read: "Read manga, comics, EPUBs, and PDFs online with guided panel view, dark mode, high-res zoom, AI audio drama broadcast, and instant bookshelf synchronization.",
    create: "Design custom multi-panel comic strips, speech bubbles, drawings, video-to-comic frames, and write e-book novels online with AI assistance and EPUB export.",
    convert: "Batch convert CBZ, CBR, PDF, and EPUB files online with automatic OCR scanning, panel splitting, AI manga translation, and Kindle formatting.",
    faq: "Learn how to use EBookCC for manga translation, comic panel layout splitting, offline local processing, and converting archives into EPUB e-books.",
    billing: "Manage your prepaid AI credits wallet, view transparent usage history, set monthly spending limits, and add funds easily.",
    ai: "Configure multi-pipeline AI settings for OCR, Vision, TTS, Text-to-Image, Director, Music, SFX, and custom encrypted API keys.",
  },
  ja: {
    home: "完全無料のオンラインマンガ作成、AI翻訳、電子書籍変換ツール。コマ割りレイアウト、高精度AI OCRによる吹き出し翻訳、Kindle対応EPUB書き出しに対応。",
    read: "コマ順ガイド、ダークモード、高解像度ズーム、AIオーディオドラマ再生、本棚同期を備えた高機能オンラインマンガ・電子書籍リーダー。",
    create: "複数コマのマンガ作成、吹き出し配置、手描きイラスト、動画からマンガ変換、AI小説執筆が可能な無料オンラインエディター。",
    convert: "CBZ、CBR、PDF、EPUBの一括変換、自動OCRスキャン、コマ分割、AIマンガ翻訳をブラウザ上でワンクリック実行。",
    faq: "EBookCCの使い方、マンガ翻訳、コマ分割、オフライン処理、Kindle向けEPUB変換に関するよくある質問と解説。",
    billing: "プリペイドウォレット残高、利用履歴、月間上限設定、チャージ機能の管理ダッシュボード。",
    ai: "OCR、視覚解析、TTS音声、画像生成、監督、BGM、効果音、ストレージのAIエンジンとAPIキー設定。",
  },
  "zh-hans": {
    home: "免费在线漫画创作、AI 漫画翻译与电子书转换工具。自定义分镜排版、精准 AI OCR 气泡识别翻译，快速导出 Kindle 适用 EPUB 文件。",
    read: "支持引导式分镜阅读、深色模式、高画质缩放、AI 广播剧朗读与个人书架同步的在线漫画与电子书阅读器。",
    create: "在线自定义多格分镜、对话气泡、手绘插图、视频转漫画截图，并结合 AI 辅助撰写小说与导出 EPUB。",
    convert: "批量转换 CBZ、CBR、PDF 与 EPUB，自动 OCR 识别、漫画分格裁切、图片拼接与 AI 漫画翻译。",
    faq: "探索 EBookCC 漫画翻译、分格裁切、离线安全处理与 EPUB 转换之常见问题与操作指南。",
    billing: "管理预付代币余额、透明账单流水、月度消费上限以及一键充值。",
    ai: "多通道 AI 引擎配置：OCR识别、视觉分析、TTS语音合成、生图、导演、音乐音效与加密密钥管理。",
  },
  "zh-hant": {
    home: "免費線上漫畫創作、AI 漫畫翻譯與電子書轉換工具。自訂分鏡版面、精準 AI OCR 氣泡辨識翻譯，快速匯出 Kindle 適用 EPUB 檔案。",
    read: "支援引導式分鏡閱讀、深色模式、高畫質縮放、AI 廣播劇朗讀與個人書架同步的線上漫畫與電子書閱讀器。",
    create: "線上自訂多格分鏡、對話框、手繪插圖、影片轉漫畫截圖，並結合 AI 輔助撰寫小說與匯出 EPUB。",
    convert: "批次轉換 CBZ、CBR、PDF 與 EPUB，自動 OCR 辨識、漫畫分格裁切、圖片拼接與 AI 漫畫翻譯。",
    faq: "探索 EBookCC 漫畫翻譯、分格裁切、離線安全處理與 EPUB 轉換之常見問題與操作指南。",
    billing: "管理預付代幣餘額、透明帳單明細、月度支出上限及快速加值。",
    ai: "多通道 AI 引擎設定：OCR辨識、視覺分析、TTS語音合成、生圖、導演、音樂音效與加密金鑰管理。",
  },
  fr: {
    home: "Outil gratuit en ligne de création de mangas et BD, traduction IA et conversion d'e-books. Export EPUB haute fidélité pour Kindle et liseuses.",
    read: "Lisez vos mangas, BD, EPUB et PDF en ligne avec lecture guidée case par case, mode sombre et synchronisation de bibliothèque.",
    create: "Concevez vos planches de BD, ajoutez des bulles de dialogue, dessinez et écrivez vos romans en ligne avec assistance IA et export EPUB.",
    convert: "Convertissez facilement vos archives CBZ, CBR et PDF en EPUB optimisés avec OCR automatique et traduction de manga par IA.",
    faq: "Toutes les réponses pour maîtriser la traduction de manga, la découpe de cases et la conversion d'e-books sur EBookCC.",
    billing: "Gérez votre portefeuille de crédits prépayés, l'historique d'utilisation et les limites mensuelles de dépenses.",
    ai: "Configurez les pipelines d'IA pour OCR, synthèse vocale, génération d'images, réalisation, musique et vos clés API.",
  },
  es: {
    home: "Herramienta gratuita online para crear cómics y manga, traducir con IA y convertir e-books. Exporta archivos EPUB compatibles con Kindle.",
    read: "Lee manga, cómics, EPUBs y PDFs online con vista guiada viñeta a viñeta, modo oscuro y sincronización de biblioteca.",
    create: "Diseña tiras cómicas de varios paneles, bocadillos de diálogo, dibuja y escribe novelas online con asistencia de IA y exportación EPUB.",
    convert: "Convierte archivos CBZ, CBR y PDF a EPUB con OCR automático, división de viñetas y traducción inteligente de manga.",
    faq: "Aprende a usar EBookCC para traducir manga, dividir viñetas y convertir cómics a EPUB para Kindle.",
    billing: "Administra tu billetera prepago de créditos, historial detallado de consumo y límites mensuales.",
    ai: "Configuración integral de IA: OCR, visión, TTS, imagen, director, música, efectos y claves cifradas.",
  },
  pt: {
    home: "Ferramenta online gratuita para criar quadrinhos e mangás, tradução com IA e conversor de e-books com exportação em EPUB para Kindle.",
    read: "Leia mangás, quadrinhos, EPUBs e PDFs online com leitura guiada painel a painel, modo escuro e sincronização de estante.",
    create: "Crie tiras de quadrinhos, balões de fala, ilustrações e escreva livros online com inteligência artificial e exportação EPUB.",
    convert: "Converta CBZ, CBR e PDF em EPUB com OCR automático, divisão de painéis e tradução de mangá com IA.",
    faq: "Tudo o que você precisa saber sobre tradução de mangá, divisão de painéis e conversão de e-books no EBookCC.",
    billing: "Gerencie sua carteira pré-paga de créditos, histórico de consumo e limite mensal de gastos.",
    ai: "Configurações de IA para OCR, voz, imagens, diretor, música, efeitos sonoros e chaves seguras.",
  },
  ko: {
    home: "무료 온라인 만화 제작, AI 번역 및 전자책 변환 툴. 맞춤형 컷 레이아웃, 정밀 AI 말풍선 OCR 번역 및 킨들용 EPUB 내보내기 지원.",
    read: "컷별 가이드 뷰, 다크 모드, 고해상도 확대, AI 오디오 드라마 및 서재 동기화를 지원하는 온라인 만화 리더.",
    create: "다양한 만화 컷 레이아웃 구성, 말풍선 삽입, 드로잉, 영상 만화 변환 및 AI 소설 작성 스튜디오.",
    convert: "CBZ, CBR, PDF, EPUB 일괄 변환, 자동 OCR 스캔, 스마트 패널 분할 및 AI 만화 번역.",
    faq: "EBookCC의 만화 번역, 패널 분할, 오프라인 보안 처리 및 전자책 변환에 대한 자주 묻는 질문.",
    billing: "선불 크레딧 지갑 잔액 관리, 투명한 사용 내역 조회 및 월간 지출 한도 설정.",
    ai: "OCR, 음성합성, 이미지 생성, 디렉터, 음악/효과음 등 파이프라인별 AI 설정 및 암호화 키 관리.",
  },
  de: {
    home: "Kostenloses Online-Tool für Comic- & Manga-Erstellung, KI-Übersetzung und E-Book-Konvertierung mit Kindle-fertigem EPUB-Export.",
    read: "Manga, Comics, EPUBs und PDFs online lesen mit Panel-Führung, Dunkelmodus und Bibliotheks-Synchronisation.",
    create: "Gestalten Sie individuelle Comic-Panels, Sprechblasen, Zeichnungen und schreiben Sie Romane mit KI-Unterstützung und EPUB-Export.",
    convert: "Konvertieren Sie CBZ-, CBR- und PDF-Dateien in Kindle-optimierte EPUB-E-Books mit automatischer OCR und KI-Übersetzung.",
    faq: "Erfahren Sie alles über Manga-Übersetzung, Panel-Aufteilung und EPUB-Konvertierung mit EBookCC.",
    billing: "Prepaid-Guthaben verwalten, transparente Nutzungshistorie und monatliches Ausgabenlimit anpassen.",
    ai: "Multi-Pipeline KI-Einstellungen für OCR, Sprachausgabe, Bildgenerierung, Musik, SFX und eigene API-Keys.",
  },
  ar: {
    home: "أداة مجانية عبر الإنترنت لإنشاء وقراءة وترجمة قصص المانجا والكوميكس بالذكاء الاصطناعي مع تحويل الكتب الإلكترونية إلى صيغة EPUB.",
    read: "اقرأ المانجا والقصص المصورة وكتب EPUB و PDF عبر الإنترنت مع عرض توجيهي مريح للعينين والوضع الداكن.",
    create: "صمم لوحات قصص مصورة متعددة، وأضف فقاعات حوارية، وارسم واكتب الروايات بالذكاء الاصطناعي مع تصدير EPUB.",
    convert: "تحويل دفعات ملفات CBZ و CBR و PDF إلى EPUB مع فحص OCR وتقسيم الإطارات وترجمة المانجا بالذكاء الاصطناعي.",
    faq: "تعرف على كيفية استخدام EBookCC لترجمة المانجا وتقسيم الإطارات وتحويل الملفات إلى كتب إلكترونية.",
    billing: "إدارة رصيد المحفظة المدفوعة مسبقاً وسجل الاستخدام الشفاف وتحديد الحد الشهري للإنفاق.",
    ai: "إعدادات مزودي الذكاء الاصطناعي لمختلف المسارات من OCR ونطق صوتي وتوليد صور وموسيقى وإدارة المفاتيح المشفرة.",
  },
  ru: {
    home: "Бесплатный онлайн-инструмент для создания комиксов и манги, перевода с помощью ИИ и конвертации в EPUB для Kindle.",
    read: "Читайте мангу, комиксы, EPUB и PDF онлайн с покадровым просмотром, темной темой и синхронизацией книжной полки.",
    create: "Создавайте многопанельные комиксы, добавляйте облака диалогов, рисуйте и пишите рассказы с поддержкой ИИ и экспортом в EPUB.",
    convert: "Конвертируйте CBZ, CBR и PDF в EPUB с автоматическим распознаванием OCR, разделением кадров и ИИ-переводом.",
    faq: "Ответы на частые вопросы по переводу манги, нарезке кадров и конвертации в EPUB на EBookCC.",
    billing: "Управление предоплаченным кошельком кредитов, прозрачная история списаний и лимиты расходов.",
    ai: "Настройка ИИ пайплайнов для OCR, синтеза речи, генерации изображений, музыки и зашифрованных ключей.",
  },
  it: {
    home: "Suite online gratuita per creare e tradurre manga con IA e convertire e-book in formato EPUB compatibile con Kindle.",
    read: "Leggi manga, fumetti, EPUB e PDF online con visualizzazione guidata vignetta per vignetta e modalità scura.",
    create: "Progetta fumetti a più vignette, balloon di dialogo, disegna e scrivi romanzi con l'aiuto dell'IA ed esportazione EPUB.",
    convert: "Converti file CBZ, CBR e PDF in EPUB con scansione OCR automatica, divisione vignette e traduzione IA.",
    faq: "Tutte le informazioni sulla traduzione di manga, suddivisione delle vignette e conversione in e-book su EBookCC.",
    billing: "Gestione del portafoglio crediti prepagato, storico transazioni e limiti mensili di spesa.",
    ai: "Impostazioni avanzate IA per OCR, sintesi vocale, generazione immagini, audio e chiavi API crittografate.",
  },
};

export interface RouteResolution {
  lang: SupportedLanguage;
  view: ViewRoute;
  canonicalPath: string;
  canonicalUrl: string;
  redirectTo?: string;
  isNotFound?: boolean;
  isIndexable: boolean;
}

const VALID_VIEWS = new Set<string>(["read", "create", "convert", "faq", "billing", "ai"]);
const INDEXABLE_VIEWS = new Set<ViewRoute>(["home", "read", "create", "convert", "faq"]);

/**
 * Builds the canonical URL for any language and view.
 * Root English home uses trailing slash ("https://ebookcc.com/") to match sitemap.xml and standard root canonicals.
 */
export function getCanonicalUrl(lang: SupportedLanguage, view: ViewRoute): string {
  if (lang === "en") {
    return view === "home" ? `${BASE_URL}/` : `${BASE_URL}/${view}`;
  }
  return view === "home" ? `${BASE_URL}/${lang}` : `${BASE_URL}/${lang}/${view}`;
}

export function getCanonicalPath(lang: SupportedLanguage, view: ViewRoute): string {
  if (lang === "en") {
    return view === "home" ? "/" : `/${view}`;
  }
  return view === "home" ? `/${lang}` : `/${lang}/${view}`;
}

/**
 * Resolves any incoming path to its normalized language, view, canonical URL, optional 301 redirect, or 404 flag.
 */
export function resolveSEORoute(pathname: string): RouteResolution {
  const rawPath = (pathname || "/").trim() || "/";
  // Collapse duplicate slashes e.g. //ko//create -> /ko/create
  const normalizedSlashes = rawPath.replace(/\/{2,}/g, "/");
  const hasTrailingSlash = normalizedSlashes.length > 1 && normalizedSlashes.endsWith("/");
  const cleanPath = hasTrailingSlash ? normalizedSlashes.slice(0, -1) : normalizedSlashes;
  const segments = cleanPath.split("/").filter(Boolean);

  // Root Homepage: "/"
  if (segments.length === 0) {
    return {
      lang: "en",
      view: "home",
      canonicalPath: "/",
      canonicalUrl: `${BASE_URL}/`,
      redirectTo: rawPath !== "/" ? "/" : undefined,
      isNotFound: false,
      isIndexable: true,
    };
  }

  const rawFirst = segments[0];
  const firstLower = rawFirst.toLowerCase();

  // Helper to resolve alias language prefixes -> canonical lowercase SupportedLanguage
  const resolveLangPrefix = (lower: string): { lang: SupportedLanguage; isAlias: boolean } | null => {
    if (lower === "en" || lower === "en-us" || lower === "en-gb") {
      return { lang: "en", isAlias: true };
    }
    if (lower === "jp" || lower === "ja-jp") {
      return { lang: "ja", isAlias: true };
    }
    if (
      lower === "zh-cn" ||
      lower === "zh_cn" ||
      lower === "zh_hans" ||
      lower === "zh" ||
      lower === "zh-sg" ||
      lower === "zh_sg"
    ) {
      return { lang: "zh-hans", isAlias: true };
    }
    if (
      lower === "zh-tw" ||
      lower === "zh_tw" ||
      lower === "zh-hk" ||
      lower === "zh_hk" ||
      lower === "zh_hant" ||
      lower === "zh-mo" ||
      lower === "zh_mo"
    ) {
      return { lang: "zh-hant", isAlias: true };
    }
    const standard = SEO_LANGUAGES.find((l) => l.code !== "en" && l.code === lower);
    if (standard) {
      return { lang: standard.code, isAlias: false };
    }
    return null;
  };

  const langMatch = resolveLangPrefix(firstLower);

  if (langMatch) {
    // Valid paths with language prefix have 1 segment (/<lang>) or 2 segments (/<lang>/<view>)
    if (segments.length > 2) {
      return {
        lang: langMatch.lang,
        view: "home",
        canonicalPath: getCanonicalPath(langMatch.lang, "home"),
        canonicalUrl: getCanonicalUrl(langMatch.lang, "home"),
        isNotFound: true,
        isIndexable: false,
      };
    }

    let view: ViewRoute = "home";
    if (segments.length === 2) {
      const secondLower = segments[1].toLowerCase();
      if (!VALID_VIEWS.has(secondLower)) {
        return {
          lang: langMatch.lang,
          view: "home",
          canonicalPath: getCanonicalPath(langMatch.lang, "home"),
          canonicalUrl: getCanonicalUrl(langMatch.lang, "home"),
          isNotFound: true,
          isIndexable: false,
        };
      }
      view = secondLower as ViewRoute;
    }

    const canonicalPath = getCanonicalPath(langMatch.lang, view);
    const canonicalUrl = getCanonicalUrl(langMatch.lang, view);

    // 301 redirect for:
    // - legacy aliases (/en/*, /jp/*, /zh-cn/*, /zh-tw/*)
    // - uppercase variants (/zh-Hans/*, /zh-Hant/*, /JA/*, /KO/Create)
    // - trailing slash variants (/ko/create/, /ja/)
    // - duplicate slashes
    // Exception: allow both /<lang>/ai and /<lang>/AI without forcing redirect if only AI casing differs
    const isAiCaseVariant =
      view === "ai" &&
      !langMatch.isAlias &&
      !hasTrailingSlash &&
      rawFirst === langMatch.lang &&
      (segments[1] === "AI" || segments[1] === "ai");

    const needsRedirect = !isAiCaseVariant && rawPath !== canonicalPath;

    return {
      lang: langMatch.lang,
      view,
      canonicalPath,
      canonicalUrl,
      redirectTo: needsRedirect ? canonicalPath : undefined,
      isNotFound: false,
      isIndexable: INDEXABLE_VIEWS.has(view),
    };
  }

  // No language prefix -> English root view (e.g. /read, /create, /convert, /faq, /billing, /ai)
  if (segments.length === 1 && VALID_VIEWS.has(firstLower)) {
    const view = firstLower as ViewRoute;
    const canonicalPath = getCanonicalPath("en", view);
    const canonicalUrl = getCanonicalUrl("en", view);

    const isAiCaseVariant = view === "ai" && !hasTrailingSlash && (rawFirst === "AI" || rawFirst === "ai");
    const needsRedirect = !isAiCaseVariant && rawPath !== canonicalPath;

    return {
      lang: "en",
      view,
      canonicalPath,
      canonicalUrl,
      redirectTo: needsRedirect ? canonicalPath : undefined,
      isNotFound: false,
      isIndexable: INDEXABLE_VIEWS.has(view),
    };
  }

  // Unknown route -> Real HTTP 404 (prevents Google Soft 404 flags on broken URLs)
  return {
    lang: "en",
    view: "home",
    canonicalPath: "/",
    canonicalUrl: `${BASE_URL}/`,
    isNotFound: true,
    isIndexable: false,
  };
}

/**
 * Generates all 13 bidirectional hreflang links for a given view.
 */
export function generateHreflangLinks(view: ViewRoute): { hreflang: string; href: string }[] {
  const links: { hreflang: string; href: string }[] = [];

  links.push({
    hreflang: "x-default",
    href: getCanonicalUrl("en", view),
  });

  for (const langConfig of SEO_LANGUAGES) {
    links.push({
      hreflang: langConfig.hreflang,
      href: getCanonicalUrl(langConfig.code, view),
    });
  }

  return links;
}

/**
 * Generates localized Schema.org JSON-LD graph.
 */
export function generateStructuredData(
  lang: SupportedLanguage,
  view: ViewRoute,
  canonicalUrl: string,
  description: string
) {
  const langConfig = SEO_LANGUAGES.find((l) => l.code === lang) || SEO_LANGUAGES[0];
  const copy = getLocalizedCopy(lang);
  const viewName =
    view === "read"
      ? copy.nav.read
      : view === "create"
        ? copy.nav.create
        : view === "convert"
          ? copy.nav.convert
          : view === "faq"
            ? copy.nav.faq
            : copy.nav.home;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        "@id": `${BASE_URL}/#webapp`,
        name: "EBookCC",
        url: canonicalUrl,
        inLanguage: langConfig.hreflang,
        applicationCategory: "DesignApplication",
        operatingSystem: "All",
        browserRequirements: "Requires modern web browser",
        description,
        offers: {
          "@type": "Offer",
          price: "0.00",
          priceCurrency: "USD",
        },
        featureList: [
          "AI Manga OCR & Dialogue Translation Tool",
          "Interactive Speech Balloon & Comic Panel Customizer",
          "CBZ, CBR, ZIP, PDF, PNG to Kindle EPUB Conversion",
          "Mobile-Optimized Guided Frame Reader & AI Audio Drama",
          "Local-First Offline Browser Processing",
        ],
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${canonicalUrl}#breadcrumbs`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: copy.nav.home,
            item: getCanonicalUrl(lang, "home"),
          },
          ...(view !== "home"
            ? [
                {
                  "@type": "ListItem",
                  position: 2,
                  name: viewName,
                  item: canonicalUrl,
                },
              ]
            : []),
        ],
      },
      ...(view === "faq"
        ? [
            {
              "@type": "FAQPage",
              "@id": `${canonicalUrl}#faq`,
              inLanguage: langConfig.hreflang,
              mainEntity: copy.faq.items.map((item) => ({
                "@type": "Question",
                name: item.q,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: item.a,
                },
              })),
            },
          ]
        : []),
    ],
  };
}

/**
 * Injects dynamic, high-precision SEO tags and localized SSR HTML into an HTML template string.
 */
export function injectSEOMetadata(
  htmlTemplate: string,
  pathname: string
): { html: string; resolution: RouteResolution } {
  const resolution = resolveSEORoute(pathname);
  const { lang, view, canonicalUrl, isNotFound, isIndexable } = resolution;

  const langConfig = SEO_LANGUAGES.find((l) => l.code === lang) || SEO_LANGUAGES[0];
  const title = isNotFound
    ? "404 Page Not Found | EBookCC"
    : SEO_TITLES[lang]?.[view] || SEO_TITLES.en[view];
  const description = isNotFound
    ? "The requested page could not be found on EBookCC."
    : SEO_DESCRIPTIONS[lang]?.[view] || SEO_DESCRIPTIONS.en[view];
  const robotsValue =
    isNotFound || !isIndexable
      ? "noindex, follow"
      : "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1";

  const hreflangLinks = isNotFound || !isIndexable ? [] : generateHreflangLinks(view);
  const ogImage = `${BASE_URL}/logo.svg`;
  const structuredData = generateStructuredData(lang, view, canonicalUrl, description);

  const seoHeadLines: string[] = [
    `    <title>${escapeHtml(title)}</title>`,
    `    <meta name="description" content="${escapeHtml(description)}" />`,
    `    <meta name="robots" content="${robotsValue}" />`,
    ...(isNotFound ? [] : [`    <link rel="canonical" href="${canonicalUrl}" />`]),
    ...hreflangLinks.map((l) => `    <link rel="alternate" hreflang="${l.hreflang}" href="${l.href}" />`),
    `    <meta property="og:title" content="${escapeHtml(title)}" />`,
    `    <meta property="og:description" content="${escapeHtml(description)}" />`,
    `    <meta property="og:url" content="${canonicalUrl}" />`,
    `    <meta property="og:type" content="website" />`,
    `    <meta property="og:site_name" content="EBookCC" />`,
    `    <meta property="og:image" content="${ogImage}" />`,
    `    <meta property="og:locale" content="${langConfig.locale}" />`,
    `    <meta name="twitter:card" content="summary_large_image" />`,
    `    <meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `    <meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `    <meta name="twitter:image" content="${ogImage}" />`,
    ...(isNotFound
      ? []
      : [
          `    <script id="ebookcc-structured-data-jsonld" type="application/ld+json">\n${JSON.stringify(structuredData, null, 2)}\n    </script>`,
        ]),
  ];

  const seoHeadBlock = seoHeadLines.join("\n");

  let modifiedHtml = htmlTemplate;

  // 1. Update <html lang="..." dir="...">
  modifiedHtml = modifiedHtml.replace(
    /<html[^>]*>/i,
    `<html lang="${langConfig.hreflang}" dir="${langConfig.dir}">`
  );

  // 2. Remove any existing static title, meta description, robots, canonical, hreflang, OG/Twitter, and json-ld
  modifiedHtml = modifiedHtml
    .replace(/<title>[\s\S]*?<\/title>/gi, "")
    .replace(/<meta\s+name=["']description["'][^>]*>/gi, "")
    .replace(/<meta\s+name=["']robots["'][^>]*>/gi, "")
    .replace(/<meta\s+name=["']keywords["'][^>]*>/gi, "")
    .replace(/<link\s+rel=["']canonical["'][^>]*>/gi, "")
    .replace(/<link\s+rel=["']alternate["'][^>]*>/gi, "")
    .replace(/<meta\s+property=["']og:[^"']+["'][^>]*>/gi, "")
    .replace(/<meta\s+name=["']twitter:[^"']+["'][^>]*>/gi, "")
    .replace(/<script\s+id=["']ebookcc-structured-data-jsonld["'][^>]*>[\s\S]*?<\/script>/gi, "");

  // 3. Inject new SEO head block right after <head>
  modifiedHtml = modifiedHtml.replace(/<head>/i, `<head>\n${seoHeadBlock}`);

  // 4. Inject rich, localized semantic SSR snapshot inside <div id="root"> to eliminate Soft 404 & thin pages
  const prerenderedBody = isNotFound
    ? generateNotFoundHTML(lang)
    : generatePrerenderedHTML(lang, view);
  modifiedHtml = modifiedHtml.replace(
    /<div\s+id=["']root["'][^>]*>[\s\S]*?<\/div>/i,
    `<div id="root">${prerenderedBody}</div>`
  );

  return { html: modifiedHtml, resolution };
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

interface LocalizedCard {
  title: string;
  desc: string;
}

interface LocalizedFaqItem {
  q: string;
  a: string;
}

interface LocalizedCopy {
  nav: { home: string; read: string; create: string; convert: string; faq: string; tag: string };
  homeSectionTitle: string;
  readSectionTitle: string;
  readCards: LocalizedCard[];
  createSectionTitle: string;
  createCards: LocalizedCard[];
  createStepsTitle: string;
  createSteps: string[];
  formatsTitle: string;
  formatsInputLabel: string;
  formatsExportLabel: string;
  convertSectionTitle: string;
  convertCards: LocalizedCard[];
  faq: {
    sectionTitle: string;
    items: LocalizedFaqItem[];
  };
  footerNote: string;
}

const LOCALIZED_COPY: Record<SupportedLanguage, LocalizedCopy> = {
  en: {
    nav: { home: "Home", read: "Manga & Book Reader", create: "Comic & Novel Creator", convert: "E-book Converter", faq: "FAQ & Help", tag: "All-in-One Comic & E-book Suite" },
    homeSectionTitle: "Explore the EBookCC Creative Suite",
    readSectionTitle: "Online Comic & E-book Reading Features",
    readCards: [
      { title: "Panel-by-Panel Guided View", desc: "Automatically detect comic frames and zoom panel-by-panel for comfortable reading on mobile and desktop screens." },
      { title: "Manga RTL & Western LTR Modes", desc: "Switch seamlessly between Japanese Right-to-Left manga direction, Left-to-Right comics, and vertical webtoon scrolling." },
      { title: "AI Audio Drama & Dark Mode", desc: "Listen to chapters with multi-voice AI audio drama playback, background ambiance, and eye-friendly dark themes." },
      { title: "Personal Bookshelf & Cloud Sync", desc: "Track reading progress across EPUB, PDF, CBZ, and CBR files and sync your library with Google Drive." },
    ],
    createSectionTitle: "Core Comic, Manga & Novel Creation Features",
    createCards: [
      { title: "Comic & Manga Panel Layout Builder", desc: "Build custom 2x2 grids, 4-koma strips, and vertical webtoon canvases with adjustable borders, gutters, and aspect ratios." },
      { title: "Smart Speech Bubble & Typography Engine", desc: "Place speech, thought, shout, and narration bubbles with rotatable tails, custom fonts, and vertical or horizontal text." },
      { title: "AI Manga Translation & OCR Inpainting", desc: "Detect dialogue text in foreign manga panels, cleanly erase source lettering, and insert localized translations." },
      { title: "Video-to-Comic Frame Extractor", desc: "Extract crisp storyboards from MP4 or WebM videos while maintaining original aspect ratios and multi-frame cleanup." },
      { title: "Rich Novel Studio & Kindle EPUB Export", desc: "Write structured chapters with illustrations and export Amazon Send-to-Kindle compliant EPUB3, PDF, and CBZ files." },
    ],
    createStepsTitle: "How to Create Comics & E-books Online",
    createSteps: [
      "Choose a comic panel template, webtoon strip, video storyboard, or blank canvas.",
      "Upload artwork, extract video frames, or sketch directly with stylus and layer tools.",
      "Add customizable speech bubbles, sound effects, or run AI OCR translation.",
      "Export your finished graphic novel or e-book to EPUB3, print-ready PDF, or CBZ.",
    ],
    formatsTitle: "Supported Specifications & Formats",
    formatsInputLabel: "Import",
    formatsExportLabel: "Export",
    convertSectionTitle: "Universal E-book & Comic Conversion Features",
    convertCards: [
      { title: "Lossless CBZ, CBR & PDF to EPUB3", desc: "Package comic archives and scanned PDFs into crisp, Kindle-compatible EPUB3 files without losing artwork detail." },
      { title: "Smart Panel Splitting & Margin Crop", desc: "Automatically split double-page spreads and trim excess white margins to maximize e-ink screen clarity." },
      { title: "Kindle & E-Reader Screen Presets", desc: "Optimize resolution and compression for Kindle Paperwhite, Oasis, Scribe, Kobo, and tablet displays." },
      { title: "AI OCR Text Layer & Translation", desc: "Extract searchable text layers from scanned pages and translate manga bubbles directly during batch conversion." },
    ],
    faq: {
      sectionTitle: "Frequently Asked Questions",
      items: [
        { q: "Is EBookCC free to use?", a: "Yes. Core comic creation, manga reading, panel splitting, and EPUB conversion run free in your browser with optional AI credits or your own API keys." },
        { q: "Can I read exported EPUB files on Kindle?", a: "Yes. EBookCC generates standard EPUB3 files tested for Amazon Send to Kindle, Kobo, Apple Books, and mobile e-readers." },
        { q: "Are my uploaded comics and novels private?", a: "EBookCC prioritizes local browser processing so your files stay on your device unless you explicitly choose cloud backup or cloud AI." },
      ],
    },
    footerNote: "Free Online Comic & Manga Creator, AI Translator, and Universal E-book Converter.",
  },
  ja: {
    nav: { home: "ホーム", read: "マンガリーダー", create: "マンガ・小説制作", convert: "電子書籍変換", faq: "よくある質問", tag: "電子書籍＆マンガスイート" },
    homeSectionTitle: "EBookCC の主な機能",
    readSectionTitle: "オンラインマンガ・電子書籍リーダー機能",
    readCards: [
      { title: "コマ別ガイドビュー", desc: "マンガのコマを自動検出し、スマートフォンでも快適に1コマずつ拡大して読み進められます。" },
      { title: "右開き・左開き・縦スクロール対応", desc: "日本の右開きマンガ、欧米の左開きコミック、縦読みWebtoonをワンクリックで切り替え可能です。" },
      { title: "AIオーディオドラマ＆ダークモード", desc: "複数キャスト音声によるAI朗読と、目に優しいダークテーマでいつでも快適に読書できます。" },
      { title: "個人本棚＆クラウド同期", desc: "EPUB・PDF・CBZ・CBRの読書進捗を自動保存し、Googleドライブの本棚とシームレスに連携します。" },
    ],
    createSectionTitle: "マンガ・小説制作スタジオの主な機能",
    createCards: [
      { title: "自在なコマ割りレイアウトビルダー", desc: "4コマ漫画、2x2グリッド、縦スクロールWebtoonなど、枠線や余白を直感的に調整して作成できます。" },
      { title: "スマート吹き出し＆縦書きテキスト", desc: "会話・心の声・叫びなど多彩な吹き出しと縦書き・横書きフォントを自由に配置できます。" },
      { title: "AIマンガ翻訳＆高精度OCR消し込み", desc: "外国語マンガのセリフを自動検出し、元の文字を自然に消去して日本語へスムーズに翻訳します。" },
      { title: "動画からマンガ・コマ抽出", desc: "動画ファイルから元の縦横比を維持したまま名シーンを切り出し、不要フレームを一括整理できます。" },
      { title: "小説エディター＆Kindle向けEPUB出力", desc: "章立てや挿絵を含む小説を執筆し、Send to Kindle対応のEPUB3・高画質PDF・CBZで書き出せます。" },
    ],
    createStepsTitle: "オンラインでマンガ・電子書籍を作る4ステップ",
    createSteps: [
      "コマ割りテンプレート、縦読み形式、または白紙キャンバスを選択します。",
      "イラスト画像を読み込み、ペンツールやレイヤー機能で描画・配置します。",
      "吹き出し・効果音を追加するか、AI OCR翻訳でセリフをローカライズします。",
      "Kindle対応のEPUB3、印刷用PDF、またはCBZ形式でダウンロードします。",
    ],
    formatsTitle: "対応ファイル形式",
    formatsInputLabel: "読み込み対応",
    formatsExportLabel: "書き出し対応",
    convertSectionTitle: "高機能電子書籍・コミック変換機能",
    convertCards: [
      { title: "CBZ・CBR・PDFからEPUB3へ無劣化変換", desc: "コミックアーカイブやスキャンPDFをKindle・各種リーダー向けEPUB3へ高速変換します。" },
      { title: "見開き自動分割＆余白トリミング", desc: "見開きページを自動検出し、不要な白余白をカットして電子ペーパー画面を最大限に活用します。" },
      { title: "Kindle端末別プリセット最適化", desc: "Kindle Paperwhite、Oasis、Scribeなどの解像度に合わせた最適なファイルサイズに調整します。" },
      { title: "AI OCRテキスト層生成＆一括翻訳", desc: "スキャン画像から検索可能なテキストを抽出し、変換と同時に多言語翻訳を実行できます。" },
    ],
    faq: {
      sectionTitle: "よくある質問（FAQ）",
      items: [
        { q: "EBookCCは無料で利用できますか？", a: "はい。マンガ作成、リーダー、コマ分割、EPUB変換などの主要機能はブラウザ上で無料にてご利用いただけます。" },
        { q: "作成したEPUBはKindleで読めますか？", a: "はい。Amazon Send to Kindle規格に準拠した標準EPUB3ファイルを書き出せるため、Kindle端末ですぐに閲覧できます。" },
        { q: "アップロードしたファイルは安全ですか？", a: "ローカルブラウザ処理を優先設計しており、明示的なクラウド同期を行わない限りファイルが外部保存されることはありません。" },
      ],
    },
    footerNote: "無料オンラインマンガ制作・AI翻訳・電子書籍変換スイート。",
  },
  "zh-hans": {
    nav: { home: "首页", read: "漫画阅读器", create: "漫画与小说创作", convert: "电子书转换器", faq: "常见问题", tag: "电子书与漫画创作平台" },
    homeSectionTitle: "探索 EBookCC 全功能创作套件",
    readSectionTitle: "在线漫画与电子书阅读功能",
    readCards: [
      { title: "智能分镜引导阅读", desc: "自动识别漫画分格并逐格放大浏览，手机与平板小屏也能获得清晰的沉浸式阅读体验。" },
      { title: "日漫右翻与国漫条漫模式", desc: "一键切换从右到左日漫翻页、从左到右双页阅读以及条漫垂直滚动模式。" },
      { title: "AI 广播剧配音与深色护眼模式", desc: "支持多角色 AI 语音朗读与背景音效，搭配护眼深色主题随时畅读。" },
      { title: "个人书架与云端同步", desc: "自动记录 EPUB、PDF、CBZ、CBR 阅读进度，并支持连接 Google Drive 个人书库。" },
    ],
    createSectionTitle: "漫画分镜与小说创作核心功能",
    createCards: [
      { title: "自由分镜网格与条漫排版", desc: "支持四格漫画、多宫格分镜与长条漫画画布，自由调整边框粗细、间距与画幅比例。" },
      { title: "智能对话气泡与排版引擎", desc: "提供对话、思考、呐喊等多样气泡样式，支持尾巴旋转及横排/竖排文字排版。" },
      { title: "AI 漫画翻译与无痕嵌字", desc: "自动识别外语漫画气泡文字，智能擦除原字并填入自然流畅的简体中文译文。" },
      { title: "视频转漫画分镜提取", desc: "保持原视频画面比例批量抽取清晰关键帧，支持多选删除与一键拼接成漫画页。" },
      { title: "小说写作与 Kindle EPUB 导出", desc: "支持章节管理与图文混排，一键导出符合 Kindle 标准的 EPUB3、高清 PDF 与 CBZ。" },
    ],
    createStepsTitle: "在线制作漫画与电子书只需 4 步",
    createSteps: [
      "选择分镜模板、四格漫画、条漫布局或空白画布。",
      "导入插图、从视频提取画面，或使用画笔与图层工具直接绘制。",
      "添加自定义对话气泡，或使用 AI OCR 一键翻译原图台词。",
      "导出为 Kindle 适用的标准 EPUB3、高清 PDF 或 CBZ 漫画包。",
    ],
    formatsTitle: "支持的输入与导出格式",
    formatsInputLabel: "支持导入",
    formatsExportLabel: "支持导出",
    convertSectionTitle: "全能电子书与漫画格式转换功能",
    convertCards: [
      { title: "CBZ、CBR、PDF 无损转 EPUB3", desc: "高速将漫画压缩包与文档转换为适配 Kindle 与各类电纸书的标准 EPUB3 电子书。" },
      { title: "双页自动裁切与智能去白边", desc: "自动识别跨页双拼图并智能裁切多余白边，让墨水屏画面利用率最大化。" },
      { title: "Kindle 与电纸书分辨率优化", desc: "针对 Kindle Paperwhite、Oasis、Scribe 等设备预设分辨率与画质压缩策略。" },
      { title: "AI OCR 文字层提取与批量翻译", desc: "从扫描图片中提取可检索文字层，并在转换流程中直接完成多语言漫画翻译。" },
    ],
    faq: {
      sectionTitle: "常见问题与使用帮助",
      items: [
        { q: "EBookCC 是免费工具吗？", a: "是的，漫画排版、阅读器、分格裁切和 EPUB 转换等核心功能均可在浏览器中免费使用，并可按需配置 AI 服务或自有 API 密钥。" },
        { q: "转换生成的 EPUB 可以发送到 Kindle 吗？", a: "可以，生成的标准 EPUB3 文件完全兼容 Amazon Send to Kindle、Kobo 及各类电子书阅读器。" },
        { q: "上传的漫画和电子书文件安全吗？", a: "EBookCC 优先在本地浏览器中处理文件，除非您主动启用云同步或云端 AI 功能，否则不会上传至外部服务器。" },
      ],
    },
    footerNote: "免费在线漫画创作、AI 漫画翻译与全能电子书转换平台。",
  },
  "zh-hant": {
    nav: { home: "首頁", read: "漫畫閱讀器", create: "漫畫與小說創作", convert: "電子書轉換器", faq: "常見問題", tag: "電子書與漫畫創作平台" },
    homeSectionTitle: "探索 EBookCC 全功能創作套件",
    readSectionTitle: "線上漫畫與電子書閱讀功能",
    readCards: [
      { title: "智慧分鏡引導閱讀", desc: "自動偵測漫畫分格並逐格放大瀏覽，手機與平板螢幕也能享受清晰的沉浸式閱讀體驗。" },
      { title: "日漫右翻與條漫垂直模式", desc: "一鍵切換右翻日漫、左翻美漫以及長條漫畫直向捲動模式。" },
      { title: "AI 廣播劇配音與深色護眼模式", desc: "支援多角色 AI 語音朗讀與背景音效，搭配護眼深色主題隨時暢讀。" },
      { title: "個人書架與雲端同步", desc: "自動儲存 EPUB、PDF、CBZ、CBR 閱讀進度，並支援連接 Google Drive 個人書庫。" },
    ],
    createSectionTitle: "漫畫分鏡與小說創作核心功能",
    createCards: [
      { title: "自由分鏡網格與條漫排版", desc: "支援四格漫畫、多宮格分鏡與長條漫畫畫布，自由調整邊框、間距與畫幅比例。" },
      { title: "智慧對話框與排版引擎", desc: "提供對話、內心獨白、吶喊等多元氣泡樣式，支援尾巴旋轉與直排／橫排文字。" },
      { title: "AI 漫畫翻譯與無痕嵌字", desc: "自動辨識外語漫畫氣泡台詞，智慧清除原字並填入自然流暢的繁體中文譯文。" },
      { title: "影片轉漫畫分鏡擷取", desc: "維持原影片長寬比批次擷取清晰畫面，支援多選刪除與一鍵拼貼成漫畫頁。" },
      { title: "小說寫作與 Kindle EPUB 匯出", desc: "支援章節管理與圖文編排，一鍵匯出符合 Kindle 標準的 EPUB3、高畫質 PDF 與 CBZ。" },
    ],
    createStepsTitle: "線上製作漫畫與電子書只需 4 步驟",
    createSteps: [
      "選擇分鏡範本、四格漫畫、條漫版型或空白畫布。",
      "匯入插畫、從影片擷取分鏡，或使用畫筆與圖層工具直接繪製。",
      "加入自訂對話框，或使用 AI OCR 一鍵翻譯原圖台詞。",
      "匯出為 Kindle 適用的標準 EPUB3、高畫質 PDF 或 CBZ 漫畫檔。",
    ],
    formatsTitle: "支援的匯入與匯出格式",
    formatsInputLabel: "支援匯入",
    formatsExportLabel: "支援匯出",
    convertSectionTitle: "全能電子書與漫畫格式轉換功能",
    convertCards: [
      { title: "CBZ、CBR、PDF 無損轉 EPUB3", desc: "高速將漫畫壓縮檔與文件轉換為適配 Kindle 與各類電子書閱讀器的標準 EPUB3。" },
      { title: "雙頁自動裁切與智慧去白邊", desc: "自動辨識跨頁雙圖並智慧裁切多餘白邊，讓電子紙螢幕空間利用率最大化。" },
      { title: "Kindle 與閱讀器解析度優化", desc: "針對 Kindle Paperwhite、Oasis、Scribe 等裝置最佳化解析度與檔案大小。" },
      { title: "AI OCR 文字層擷取與批次翻譯", desc: "從掃描圖片擷取可搜尋文字層，並在轉檔流程中直接完成多語言漫畫翻譯。" },
    ],
    faq: {
      sectionTitle: "常見問題與使用說明",
      items: [
        { q: "EBookCC 是免費工具嗎？", a: "是的，漫畫排版、閱讀器、分格裁切與 EPUB 轉換等核心功能皆可在瀏覽器中免費使用，並可自由搭配 AI 服務或自有 API 金鑰。" },
        { q: "轉換產生的 EPUB 可以在 Kindle 上閱讀嗎？", a: "可以，匯出的標準 EPUB3 檔案完全相容於 Amazon Send to Kindle、Kobo 及各式電子書閱讀器。" },
        { q: "上傳的漫畫與電子書檔案安全嗎？", a: "EBookCC 優先採用本機瀏覽器運算，除非您主動開啟雲端備份或雲端 AI 功能，否則檔案不會外流。" },
      ],
    },
    footerNote: "免費線上漫畫創作、AI 漫畫翻譯與全能電子書轉換平台。",
  },
  ko: {
    nav: { home: "홈", read: "만화 리더", create: "만화 & 소설 제작", convert: "전자책 변환기", faq: "자주 묻는 질문", tag: "만화 제작 & 전자책 변환 스튜디오" },
    homeSectionTitle: "EBookCC 주요 기능 바로가기",
    readSectionTitle: "온라인 독서 및 만화 리더 기능",
    readCards: [
      { title: "컷별 스마트 가이드 뷰", desc: "만화 컷을 자동으로 감지하여 패널 단위로 확대 감상할 수 있어 모바일 화면에서도 편리합니다." },
      { title: "만화 읽기 방향 전환 (RTL/LTR)", desc: "일본 만화(우측에서 좌측), 서양 그래픽 노블(좌측에서 우측) 및 웹툰 세로 스크롤을 자유롭게 전환합니다." },
      { title: "AI 오디오 드라마 & 다크 모드", desc: "다중 성우 AI 음성 낭독과 야간 독서에 편안한 다크 테마 및 선명한 텍스트 렌더링을 제공합니다." },
      { title: "개인 서재 & 클라우드 연동", desc: "EPUB, PDF, CBZ, CBR 독서 진행률을 자동 저장하며 Google Drive 클라우드와 연동할 수 있습니다." },
    ],
    createSectionTitle: "핵심 만화 제작 및 창작 도구",
    createCards: [
      { title: "맞춤형 만화 컷 레이아웃 빌더", desc: "2x2, 1x3, 4컷 만화, 웹툰 세로 스크롤 레이아웃 및 컷 크기와 간격을 자유롭게 조절할 수 있습니다." },
      { title: "스마트 말풍선 & 대사 엔진", desc: "대화, 생각, 외침 등 다양한 말풍선 배치와 꼬리 회전, 가로쓰기 및 세로쓰기 대사 입력을 지원합니다." },
      { title: "AI 만화 번역 & 스마트 OCR", desc: "외국어 원본 만화 속 대사를 자동 스캔하여 깨끗하게 제거하고 자연스러운 한국어로 즉시 번역합니다." },
      { title: "영상에서 만화 컷 자동 추출", desc: "동영상 원본 비율을 유지하며 핵심 장면을 추출하고 불필요한 프레임을 일괄 정리해 만화로 구성합니다." },
      { title: "소설 작성 & 킨들 EPUB 내보내기", desc: "챕터별 소설 집필과 삽화 배치를 지원하며 Kindle 호환 EPUB3, 고해상도 PDF, CBZ로 무료 내보냅니다." },
    ],
    createStepsTitle: "만화 및 전자책 제작 가이드 (4단계)",
    createSteps: [
      "단일 컷, 4컷 만화, 웹툰 스크롤 또는 빈 캔버스 중 원하는 템플릿을 선택합니다.",
      "로컬 이미지를 삽입하거나 영상에서 컷을 추출하고 브러시 도구로 스케치합니다.",
      "캐릭터 위치에 맞춰 말풍선을 배치하고 대사를 입력하거나 AI 번역을 실행합니다.",
      "Amazon Send to Kindle용 EPUB3, 고화질 PDF 또는 CBZ 포맷으로 즉시 저장합니다.",
    ],
    formatsTitle: "지원 파일 형식",
    formatsInputLabel: "가져오기",
    formatsExportLabel: "내보내기",
    convertSectionTitle: "만능 전자책 변환 핵심 기능",
    convertCards: [
      { title: "무손실 변환 (CBZ, CBR, PDF to EPUB)", desc: "만화 압축 파일과 문서를 킨들 및 전자책 단말기에 최적화된 표준 EPUB3 포맷으로 고속 변환합니다." },
      { title: "스마트 컷 분할 및 여백 자동 크롭", desc: "이중 펼침면 자동 분할과 공백 여백 제거로 전자책 단말기 화면을 100% 채워 감상할 수 있습니다." },
      { title: "킨들 화면 비율 최적화", desc: "Kindle Paperwhite, Oasis, Scribe 등 기기별 해상도에 맞추어 파일 용량과 가독성을 최적화합니다." },
      { title: "AI OCR 텍스트 레이어 생성", desc: "스캔 이미지 속 문자를 디지털 텍스트 레이어로 추출하여 검색과 번역이 가능한 전자책으로 업그레이드합니다." },
    ],
    faq: {
      sectionTitle: "자주 묻는 질문 (FAQ)",
      items: [
        { q: "EBookCC 만화 제작기는 무료인가요?", a: "네, 만화 컷 제작, 말풍선 편집, 리더, 소설 작성 및 EPUB 내보내기 핵심 기능은 설치 없이 브라우저에서 무료로 사용할 수 있습니다." },
        { q: "킨들(Kindle)에서 바로 읽을 수 있는 파일로 저장되나요?", a: "네, 생성된 EPUB3 파일은 Amazon Send to Kindle 및 전자책 단말기 표준 사양을 완벽히 충족합니다." },
        { q: "업로드한 파일과 개인정보는 안전한가요?", a: "EBookCC는 브라우저 로컬 처리를 우선으로 하며 사용자 동의 없이 개인 파일을 외부 서버에 저장하지 않습니다." },
      ],
    },
    footerNote: "무료 온라인 만화 제작, AI 번역 및 만능 전자책 변환 스튜디오.",
  },
  pt: {
    nav: { home: "Início", read: "Leitor de Mangás", create: "Criador de Quadrinhos", convert: "Conversor EPUB", faq: "Perguntas Frequentes", tag: "Suíte de E-books e Mangás" },
    homeSectionTitle: "Explore a Suíte Criativa EBookCC",
    readSectionTitle: "Recursos do Leitor Online de Mangás e E-books",
    readCards: [
      { title: "Leitura Guiada Painel a Painel", desc: "Detecte quadros automaticamente e amplie cada cena para ler mangás e HQs com conforto no celular ou PC." },
      { title: "Modos Mangá (RTL), HQ (LTR) e Webtoon", desc: "Alterne facilmente entre leitura japonesa da direita para a esquerda, quadrinhos ocidentais e rolagem vertical." },
      { title: "Áudio Drama com IA e Modo Escuro", desc: "Ouça seus capítulos com múltiplas vozes sintetizadas por IA e leia à noite sem cansar a vista." },
      { title: "Estante Pessoal e Sincronização na Nuvem", desc: "Salve seu progresso em arquivos EPUB, PDF, CBZ e CBR e sincronize sua biblioteca com o Google Drive." },
    ],
    createSectionTitle: "Recursos de Criação de Quadrinhos, Mangás e Livros",
    createCards: [
      { title: "Construtor de Painéis e Páginas", desc: "Crie grades personalizadas, tirinhas de 4 quadros e webtoons verticais ajustando bordas e espaçamentos." },
      { title: "Balões de Fala e Tipografia Inteligente", desc: "Adicione balões de fala, pensamento e grito com pontas ajustáveis, fontes variadas e alinhamento preciso." },
      { title: "Tradutor de Mangá com IA e OCR", desc: "Detecte textos estrangeiros nos quadros, limpe o texto original automaticamente e insira traduções em português." },
      { title: "Conversor de Vídeo para Quadrinhos", desc: "Extraia quadros nítidos de vídeos preservando a proporção original e remova cenas indesejadas em lote." },
      { title: "Editor de Romances e Exportação Kindle EPUB", desc: "Escreva capítulos ilustrados e exporte diretamente em EPUB3 compatível com Send to Kindle, PDF ou CBZ." },
    ],
    createStepsTitle: "Como Criar Quadrinhos e E-books Online em 4 Passos",
    createSteps: [
      "Escolha um modelo de grade de quadrinhos, tirinha webtoon ou tela em branco.",
      "Envie suas ilustrações, extraia quadros de vídeo ou desenhe diretamente no navegador.",
      "Adicione balões de diálogo personalizados ou traduza páginas de mangá com OCR e IA.",
      "Exporte sua obra final em EPUB3 para Kindle, PDF de alta resolução ou arquivo CBZ.",
    ],
    formatsTitle: "Formatos Suportados",
    formatsInputLabel: "Importação",
    formatsExportLabel: "Exportação",
    convertSectionTitle: "Recursos do Conversor Universal de E-books",
    convertCards: [
      { title: "CBZ, CBR e PDF para EPUB3 sem Perdas", desc: "Converta pacotes de quadrinhos e PDFs em arquivos EPUB3 otimizados para Kindle e Kobo." },
      { title: "Divisão Inteligente de Páginas Duplas", desc: "Separe páginas duplas automaticamente e remova margens brancas para aproveitar toda a tela do e-reader." },
      { title: "Perfis para Kindle Paperwhite e Scribe", desc: "Ajuste resolução e compressão sob medida para dispositivos Kindle, Kobo e tablets." },
      { title: "Camada de Texto OCR e Tradução em Lote", desc: "Extraia texto pesquisável de páginas digitalizadas e traduza balões de mangá durante a conversão." },
    ],
    faq: {
      sectionTitle: "Perguntas Frequentes",
      items: [
        { q: "O EBookCC é gratuito?", a: "Sim! A criação de quadrinhos, o leitor online, a divisão de painéis e a conversão para EPUB funcionam gratuitamente no navegador." },
        { q: "Os arquivos EPUB funcionam no Kindle?", a: "Sim, o EBookCC gera arquivos EPUB3 padronizados e compatíveis com Amazon Send to Kindle, Kobo e Apple Books." },
        { q: "Meus arquivos enviados ficam protegidos?", a: "O processamento ocorre prioritariamente no próprio navegador, mantendo seus arquivos privados no seu dispositivo." },
      ],
    },
    footerNote: "Criador Online Gratuito de Quadrinhos e Mangás, Tradutor com IA e Conversor de E-books.",
  },
  fr: {
    nav: { home: "Accueil", read: "Lecteur BD & Manga", create: "Créateur BD & Roman", convert: "Convertisseur EPUB", faq: "FAQ & Aide", tag: "Suite BD & E-books en Ligne" },
    homeSectionTitle: "Découvrir la Suite Créative EBookCC",
    readSectionTitle: "Fonctionnalités du Lecteur Manga & E-book",
    readCards: [
      { title: "Lecture Guidée Case par Case", desc: "Détectez automatiquement les cases et zoomez planche par planche sur mobile comme sur ordinateur." },
      { title: "Sens Manga (RTL), BD (LTR) et Webtoon", desc: "Basculez instantanément entre lecture japonaise de droite à gauche, BD franco-belge et défilement vertical." },
      { title: "Audio Drama IA et Mode Sombre", desc: "Écoutez vos chapitres avec des voix multiples générées par IA et profitez d'un mode nuit reposant." },
      { title: "Bibliothèque et Synchronisation Cloud", desc: "Suivez votre progression EPUB, PDF, CBZ et CBR et synchronisez votre collection avec Google Drive." },
    ],
    createSectionTitle: "Outils de Création de BD, Manga et Romans",
    createCards: [
      { title: "Éditeur de Planches et Cases", desc: "Créez des grilles sur mesure, strips 4-koma et webtoons verticaux avec marges et bordures réglables." },
      { title: "Bulles de Dialogue et Typographie", desc: "Ajoutez des bulles de parole, pensée ou cri avec queues orientables et polices adaptées aux mangas." },
      { title: "Traduction Manga IA et OCR", desc: "Détectez automatiquement les textes étrangers, effacez l'original proprement et insérez votre traduction en français." },
      { title: "Extraction Vidéo vers BD", desc: "Extrayez des scènes nettes depuis vos vidéos en conservant le ratio d'origine pour composer des planches." },
      { title: "Studio Roman et Export Kindle EPUB3", desc: "Rédigez vos chapitres illustrés et exportez en EPUB3 compatible Send to Kindle, PDF haute définition ou CBZ." },
    ],
    createStepsTitle: "Créer une BD ou un E-book en 4 Étapes",
    createSteps: [
      "Choisissez un modèle de cases, un format webtoon ou une toile vierge.",
      "Importez vos illustrations, capturez des images vidéo ou dessinez directement avec les calques.",
      "Placez vos bulles de dialogue ou lancez la traduction OCR par IA.",
      "Exportez votre livre final au format EPUB3 pour Kindle, PDF ou CBZ.",
    ],
    formatsTitle: "Formats Pris en Charge",
    formatsInputLabel: "Import",
    formatsExportLabel: "Export",
    convertSectionTitle: "Convertisseur Universel d'E-books et BD",
    convertCards: [
      { title: "CBZ, CBR et PDF vers EPUB3 sans Perte", desc: "Transformez vos archives BD et documents PDF en fichiers EPUB3 prêts pour Kindle et Kobo." },
      { title: "Découpe de Doubles Pages et Recadrage", desc: "Séparez les doubles planches et supprimez les marges blanches pour optimiser l'écran des liseuses." },
      { title: "Préréglages Kindle et Liseuses", desc: "Adaptez résolution et compression pour Kindle Paperwhite, Oasis, Scribe et tablettes." },
      { title: "Couche Texte OCR et Traduction IA", desc: "Extrayez le texte des pages scannées et traduisez vos mangas directement lors de la conversion." },
    ],
    faq: {
      sectionTitle: "Questions Fréquentes",
      items: [
        { q: "EBookCC est-il gratuit ?", a: "Oui, la création de BD, la lecture, la découpe de cases et la conversion EPUB fonctionnent gratuitement dans votre navigateur." },
        { q: "Mes fichiers EPUB fonctionnent-ils sur Kindle ?", a: "Oui, EBookCC exporte des fichiers EPUB3 conformes à Amazon Send to Kindle, Kobo et Apple Books." },
        { q: "Mes fichiers restent-ils privés ?", a: "Le traitement s'effectue en priorité localement dans votre navigateur afin de préserver la confidentialité de vos œuvres." },
      ],
    },
    footerNote: "Créateur de BD & Manga en Ligne Gratuit, Traducteur IA et Convertisseur d'E-books.",
  },
  es: {
    nav: { home: "Inicio", read: "Lector Cómic", create: "Creador Cómic", convert: "Conversor EPUB", faq: "Preguntas Frecuentes", tag: "Suite de Cómics y E-books" },
    homeSectionTitle: "Explora la Suite Creativa EBookCC",
    readSectionTitle: "Funciones del Lector Online de Manga y E-books",
    readCards: [
      { title: "Vista Guiada Viñeta a Viñeta", desc: "Detecta paneles automáticamente y amplía cada escena para leer cómodamente en móvil o escritorio." },
      { title: "Lectura Manga (RTL), Cómic (LTR) y Webtoon", desc: "Alterna entre lectura japonesa de derecha a izquierda, cómic occidental y desplazamiento vertical." },
      { title: "Audio Drama con IA y Modo Oscuro", desc: "Escucha capítulos con múltiples voces generadas por IA y disfruta de lectura nocturna descansada." },
      { title: "Biblioteca Personal y Nube", desc: "Guarda tu progreso en EPUB, PDF, CBZ y CBR y sincroniza tu colección con Google Drive." },
    ],
    createSectionTitle: "Herramientas para Crear Cómics, Manga y Novelas",
    createCards: [
      { title: "Constructor de Viñetas y Páginas", desc: "Diseña cuadrículas personalizadas, tiras 4-koma y webtoons verticales con bordes y márgenes flexibles." },
      { title: "Motor de Bocadillos y Tipografía", desc: "Inserta globos de diálogo, pensamiento y grito con puntas giratorias y fuentes personalizables." },
      { title: "Traductor de Manga con IA y OCR", desc: "Detecta diálogos en otro idioma, borra el texto original limpiamente e inserta traducciones en español." },
      { title: "Video a Viñetas de Cómic", desc: "Extrae fotogramas nítidos manteniendo la relación de aspecto original para armar tus páginas." },
      { title: "Estudio de Novelas y Exportación Kindle EPUB", desc: "Escribe capítulos con ilustraciones y exporta en EPUB3 compatible con Send to Kindle, PDF o CBZ." },
    ],
    createStepsTitle: "Cómo Crear Cómics y E-books Online en 4 Pasos",
    createSteps: [
      "Elige una plantilla de viñetas, formato webtoon o lienzo en blanco.",
      "Sube tus ilustraciones, extrae cuadros de video o dibuja con pinceles y capas.",
      "Coloca bocadillos de diálogo o traduce páginas con OCR e IA.",
      "Descarga tu obra en EPUB3 para Kindle, PDF de alta resolución o CBZ.",
    ],
    formatsTitle: "Formatos Compatibles",
    formatsInputLabel: "Entrada",
    formatsExportLabel: "Exportación",
    convertSectionTitle: "Conversor Universal de E-books y Cómics",
    convertCards: [
      { title: "CBZ, CBR y PDF a EPUB3 sin Pérdidas", desc: "Convierte archivos de cómics y PDFs en libros EPUB3 listos para Kindle y e-readers." },
      { title: "División de Páginas Dobles y Recorte", desc: "Divide automáticamente páginas dobles y recorta márgenes blancos para máxima legibilidad." },
      { title: "Optimización para Kindle y Kobo", desc: "Ajusta resolución y compresión para Kindle Paperwhite, Oasis, Scribe y tabletas." },
      { title: "Capa de Texto OCR y Traducción IA", desc: "Extrae texto buscable de páginas escaneadas y traduce manga durante la conversión por lotes." },
    ],
    faq: {
      sectionTitle: "Preguntas Frecuentes",
      items: [
        { q: "¿Es EBookCC gratuito?", a: "Sí, las herramientas de creación de cómics, lectura, división de viñetas y conversión a EPUB son gratuitas en el navegador." },
        { q: "¿Puedo leer los archivos EPUB en Kindle?", a: "Sí, EBookCC genera EPUB3 estándar totalmente compatible con Amazon Send to Kindle y lectores electrónicos." },
        { q: "¿Son privados mis archivos?", a: "El procesamiento se realiza prioritariamente de forma local en tu navegador para proteger tus archivos." },
      ],
    },
    footerNote: "Creador Online Gratuito de Cómics y Manga, Traductor IA y Conversor Universal de E-books.",
  },
  de: {
    nav: { home: "Startseite", read: "Comic Reader", create: "Comic Studio", convert: "E-Book Konverter", faq: "FAQ & Hilfe", tag: "E-Book & Comic Suite" },
    homeSectionTitle: "Entdecken Sie die EBookCC Suite",
    readSectionTitle: "Online Comic- & E-Book-Reader Funktionen",
    readCards: [
      { title: "Geführte Panel-Ansicht", desc: "Erkennt Comic-Panels automatisch und zoomt Bild für Bild für entspanntes Lesen auf Smartphone und Desktop." },
      { title: "Manga (RTL), Comic (LTR) & Webtoon", desc: "Wechseln Sie nahtlos zwischen japanischer Leserichtung, westlichen Comics und vertikalem Webtoon-Scrollen." },
      { title: "KI-Hörspiel & Dunkelmodus", desc: "Hören Sie Kapitel mit mehrstimmiger KI-Sprachausgabe und nutzen Sie den augenschonenden Dunkelmodus." },
      { title: "Persönliches Bücherregal & Cloud", desc: "Speichert Lesefortschritte für EPUB, PDF, CBZ und CBR und synchronisiert mit Google Drive." },
    ],
    createSectionTitle: "Funktionen für Comic-, Manga- & Roman-Erstellung",
    createCards: [
      { title: "Flexibler Panel-Layout-Builder", desc: "Erstellen Sie Raster, 4-Koma-Strips und vertikale Webtoons mit frei anpassbaren Rahmen und Abständen." },
      { title: "Sprechblasen- & Typografie-Engine", desc: "Fügen Sie Sprech-, Gedanken- und Rufblasen mit drehbaren Spitzen und individuellen Schriftarten hinzu." },
      { title: "KI-Manga-Übersetzung & OCR", desc: "Erkennt fremdsprachige Dialoge, entfernt Originaltext sauber und fügt deutsche Übersetzungen ein." },
      { title: "Video-zu-Comic-Extraktor", desc: "Extrahieren Sie scharfe Einzelbilder im Original-Seitenverhältnis aus Videos für Storyboards und Comics." },
      { title: "Roman-Editor & Kindle EPUB3 Export", desc: "Verfassen Sie Kapitel mit Illustrationen und exportieren Sie Send-to-Kindle-fähige EPUB3-, PDF- und CBZ-Dateien." },
    ],
    createStepsTitle: "Comics & E-Books in 4 Schritten erstellen",
    createSteps: [
      "Wählen Sie eine Panel-Vorlage, ein Webtoon-Layout oder eine leere Zeichenfläche.",
      "Laden Sie Illustrationen hoch, extrahieren Sie Video-Frames oder zeichnen Sie direkt im Browser.",
      "Platzieren Sie Sprechblasen oder starten Sie die automatische KI-OCR-Übersetzung.",
      "Exportieren Sie Ihr Werk als Kindle-EPUB3, hochauflösendes PDF oder CBZ-Archiv.",
    ],
    formatsTitle: "Unterstützte Dateiformate",
    formatsInputLabel: "Import",
    formatsExportLabel: "Export",
    convertSectionTitle: "Universeller E-Book- & Comic-Konverter",
    convertCards: [
      { title: "Verlustfrei: CBZ, CBR & PDF zu EPUB3", desc: "Verwandelt Comic-Archive und PDFs in gestochen scharfe EPUB3-Dateien für Kindle und Kobo." },
      { title: "Doppelseiten-Split & Randzuschnitt", desc: "Trennt Doppelseiten automatisch und entfernt weiße Ränder für maximale Lesbarkeit auf E-Ink-Displays." },
      { title: "Kindle- & E-Reader-Presets", desc: "Optimiert Auflösung und Dateigröße speziell für Kindle Paperwhite, Oasis, Scribe und Tablets." },
      { title: "KI-OCR-Textebene & Übersetzung", desc: "Extrahiert durchsuchbaren Text aus gescannten Seiten und übersetzt Sprechblasen direkt beim Konvertieren." },
    ],
    faq: {
      sectionTitle: "Häufig gestellte Fragen",
      items: [
        { q: "Ist EBookCC kostenlos?", a: "Ja, Comic-Erstellung, Reader, Panel-Aufteilung und EPUB-Konvertierung sind kostenlos direkt im Browser nutzbar." },
        { q: "Funktionieren die EPUB-Dateien auf dem Kindle?", a: "Ja, EBookCC erzeugt standardkonforme EPUB3-Dateien für Amazon Send to Kindle, Kobo und Apple Books." },
        { q: "Bleiben meine Dateien privat?", a: "EBookCC verarbeitet Dateien vorrangig lokal im Browser, sodass Ihre Werke ohne Ihre Zustimmung nicht gespeichert werden." },
      ],
    },
    footerNote: "Kostenloser Online Comic- & Manga-Creator, KI-Übersetzer und universeller E-Book-Konverter.",
  },
  ar: {
    nav: { home: "الرئيسية", read: "قارئ المانجا", create: "استوديو القصص المصورة", convert: "محول الكتب", faq: "الأسئلة الشائعة", tag: "منصة الكتب والمانجا" },
    homeSectionTitle: "استكشف أدوات EBookCC الإبداعية",
    readSectionTitle: "ميزات قارئ المانجا والكتب الإلكترونية",
    readCards: [
      { title: "عرض توجيهي إطاراً بإطار", desc: "اكتشاف تلقائي لإطارات المانجا وتكبيرها بوضوح لقراءة مريحة على الهواتف والحواسيب." },
      { title: "اتجاه قراءة المانجا والكتب", desc: "تبديل سلس بين القراءة من اليمين إلى اليسار واليسار إلى اليمين والتمرير العمودي للويبتون." },
      { title: "دراما صوتية بالذكاء الاصطناعي ووضع داكن", desc: "استمع للفصول بأصوات متعددة بالذكاء الاصطناعي مع وضع ليلي مريح للعينين." },
      { title: "مكتبة شخصية ومزامنة سحابية", desc: "حفظ تلقائي لتقدم القراءة لملفات EPUB و PDF و CBZ مع مزامنة Google Drive." },
    ],
    createSectionTitle: "أدوات إنشاء القصص المصورة والروايات",
    createCards: [
      { title: "منشئ تخطيطات الإطارات والصفحات", desc: "تصميم شبكات مخصصة وشرائط مانجا وويبتون عمودي مع التحكم في الحدود والمسافات." },
      { title: "محرك فقاعات الحوار والخطوط", desc: "إضافة فقاعات الكلام والتفكير والصراخ مع توجيه الذيل ودعم الكتابة العربية الكاملة." },
      { title: "ترجمة المانجا بالذكاء الاصطناعي و OCR", desc: "التعرف التلقائي على نصوص المانجا الأجنبية وإزالتها بنظافة واستبدالها بترجمة عربية دقيقة." },
      { title: "تحويل الفيديو إلى إطارات قصص مصورة", desc: "استخراج مشاهد واضحة من الفيديوهات مع الحفاظ على نسبة العرض الأصلية وتنظيف الإطارات." },
      { title: "استوديو الروايات وتصدير EPUB لكيندل", desc: "كتابة الفصول مع الرسوم التوضيحية وتصدير ملفات EPUB3 المتوافقة مع Kindle و PDF و CBZ." },
    ],
    createStepsTitle: "كيف تنشئ قصة مصورة أو كتاباً إلكترونياً في 4 خطوات",
    createSteps: [
      "اختر قالب إطارات أو تخطيط ويبتون عمودي أو لوحة فارغة.",
      "ارفع رسوماتك أو استخرج لقطات من فيديو أو ارسم مباشرة بأدوات الطبقات.",
      "أضف فقاعات الحوار أو استخدم ترجمة OCR بالذكاء الاصطناعي.",
      "صدّر عملك النهائي بصيغة EPUB3 لأجهزة Kindle أو PDF عالي الدقة أو CBZ.",
    ],
    formatsTitle: "الصيغ المدعومة",
    formatsInputLabel: "الاستيراد",
    formatsExportLabel: "التصدير",
    convertSectionTitle: "ميزات محول الكتب الإلكترونية الشامل",
    convertCards: [
      { title: "تحويل CBZ و CBR و PDF إلى EPUB3", desc: "تحويل سريع وعالي الجودة لأرشيفات القصص المصورة والمستندات إلى كتب EPUB3." },
      { title: "تقسيم الصفحات المزدوجة وقص الهوامش", desc: "فصل الصفحات المزدوجة تلقائياً وإزالة الهوامش البيضاء لتحسين القراءة على شاشات الحبر الإلكتروني." },
      { title: "تحسين دقة أجهزة Kindle و Kobo", desc: "إعدادات جاهزة لدقة وضغط الملفات لأجهزة Kindle Paperwhite و Oasis و Scribe." },
      { title: "استخراج النص عبر OCR والترجمة", desc: "إنشاء طبقة نصية قابلة للبحث والترجمة مباشرة من الصفحات الممسوحة ضوئياً." },
    ],
    faq: {
      sectionTitle: "الأسئلة الشائعة",
      items: [
        { q: "هل EBookCC مجاني للاستخدام؟", a: "نعم، أدوات إنشاء القصص المصورة والقارئ وتقسيم الإطارات وتحويل EPUB مجانية تماماً عبر المتصفح." },
        { q: "هل تعمل ملفات EPUB على أجهزة Kindle؟", a: "نعم، ينتج EBookCC ملفات EPUB3 قياسية متوافقة تماماً مع Amazon Send to Kindle و Kobo." },
        { q: "هل ملفاتي آمنة وخاصة؟", a: "يعطي EBookCC الأولوية للمعالجة المحلية داخل المتصفح للحفاظ على خصوصية ملفاتك." },
      ],
    },
    footerNote: "أداة مجانية عبر الإنترنت لإنشاء وترجمة المانجا وتحويل الكتب الإلكترونية.",
  },
  ru: {
    nav: { home: "Главная", read: "Читалка манги", create: "Студия комиксов", convert: "Конвертер EPUB", faq: "FAQ", tag: "Студия комиксов и электронных книг" },
    homeSectionTitle: "Возможности творческой студии EBookCC",
    readSectionTitle: "Функции онлайн-читалки манги и книг",
    readCards: [
      { title: "Покадровый просмотр панелей", desc: "Автоматическое определение кадров комикса и плавное увеличение для удобного чтения на любом экране." },
      { title: "Режимы Манга (RTL), Комикс (LTR) и Вебтун", desc: "Мгновенное переключение между японским направлением чтения, западными комиксами и вертикальной лентой." },
      { title: "ИИ-аудиодрама и темная тема", desc: "Слушайте главы с многоголосой ИИ-озвучкой и читайте ночью в комфортной темной теме." },
      { title: "Личная полка и облачная синхронизация", desc: "Автосохранение прогресса для EPUB, PDF, CBZ и CBR и синхронизация с Google Диском." },
    ],
    createSectionTitle: "Инструменты для создания комиксов и новелл",
    createCards: [
      { title: "Конструктор сеток и страниц комикса", desc: "Создавайте 4-кома, многопанельные развороты и вертикальные вебтуны с настройкой рамок и отступов." },
      { title: "Облака диалогов и типографика", desc: "Добавляйте облака речи, мыслей и крика с поворотными хвостиками и гибкой настройкой шрифтов." },
      { title: "ИИ-перевод манги и OCR-очистка", desc: "Автоматическое распознавание иностранного текста, аккуратная очистка фона и вставка перевода на русском." },
      { title: "Извлечение кадров из видео в комикс", desc: "Получайте четкие кадры из видео с сохранением исходных пропорций для быстрой верстки комиксов." },
      { title: "Редактор новелл и экспорт в Kindle EPUB3", desc: "Пишите главы с иллюстрациями и экспортируйте готовые книги в EPUB3 для Kindle, PDF и CBZ." },
    ],
    createStepsTitle: "Как создать комикс или электронную книгу за 4 шага",
    createSteps: [
      "Выберите шаблон раскадровки, формат вебтуна или пустой холст.",
      "Загрузите иллюстрации, извлеките кадры из видео или рисуйте кистями со слоями.",
      "Добавьте облака диалогов или запустите автоматический ИИ-перевод через OCR.",
      "Сохраните готовую книгу в формате EPUB3 для Kindle, PDF высокого качества или CBZ.",
    ],
    formatsTitle: "Поддерживаемые форматы",
    formatsInputLabel: "Импорт",
    formatsExportLabel: "Экспорт",
    convertSectionTitle: "Универсальный конвертер книг и комиксов",
    convertCards: [
      { title: "CBZ, CBR и PDF в EPUB3 без потерь", desc: "Быстрая упаковка архивов комиксов и PDF в стандартный формат EPUB3 для Kindle и ридеров." },
      { title: "Разделение разворотов и обрезка полей", desc: "Автоматическая нарезка двойных страниц и удаление белых полей для экранов E-Ink." },
      { title: "Пресеты для Kindle Paperwhite и Scribe", desc: "Оптимизация разрешения и сжатия под популярные электронные книги и планшеты." },
      { title: "Текстовый слой OCR и пакетный перевод", desc: "Извлечение текста со сканов с возможностью перевода манги прямо во время конвертации." },
    ],
    faq: {
      sectionTitle: "Часто задаваемые вопросы",
      items: [
        { q: "EBookCC действительно бесплатен?", a: "Да, создание комиксов, читалка, нарезка кадров и конвертация в EPUB работают бесплатно прямо в браузере." },
        { q: "Подойдут ли файлы EPUB для Kindle?", a: "Да, EBookCC формирует стандартные файлы EPUB3, полностью совместимые с Amazon Send to Kindle и Kobo." },
        { q: "Безопасны ли загруженные файлы?", a: "Обработка преимущественно выполняется локально в вашем браузере без передачи личных файлов на сторонние серверы." },
      ],
    },
    footerNote: "Бесплатный онлайн-конструктор комиксов и манги, ИИ-переводчик и конвертер электронных книг.",
  },
  it: {
    nav: { home: "Home", read: "Lettore Manga", create: "Crea Fumetti", convert: "Convertitore EPUB", faq: "Domande Frequenti", tag: "Suite Fumetti ed E-book" },
    homeSectionTitle: "Esplora la Suite Creativa EBookCC",
    readSectionTitle: "Funzioni del Lettore Online di Manga ed E-book",
    readCards: [
      { title: "Lettura Guidata Vignetta per Vignetta", desc: "Rileva automaticamente le vignette e ingrandisce ogni scena per una lettura fluida su smartphone e desktop." },
      { title: "Modalità Manga (RTL), Fumetto (LTR) e Webtoon", desc: "Passa con un clic dalla lettura giapponese da destra a sinistra al formato occidentale o scorrimento verticale." },
      { title: "Audio Drama IA e Modalità Scura", desc: "Ascolta i capitoli con voci multiple generate da IA e leggi di notte senza affaticare la vista." },
      { title: "Libreria Personale e Cloud", desc: "Salva i progressi di lettura per EPUB, PDF, CBZ e CBR e sincronizza con Google Drive." },
    ],
    createSectionTitle: "Strumenti per Creare Fumetti, Manga e Romanzi",
    createCards: [
      { title: "Editor di Griglie e Vignette", desc: "Crea layout personalizzati, strisce 4-koma e webtoon verticali regolando bordi e spaziature." },
      { title: "Motore Balloon e Tipografia", desc: "Aggiungi balloon di dialogo, pensiero e urlo con codine orientabili e caratteri personalizzati." },
      { title: "Traduttore Manga IA e OCR", desc: "Rileva i testi stranieri, rimuove l'originale in modo pulito e inserisce la traduzione in italiano." },
      { title: "Da Video a Vignette Fumetto", desc: "Estrai fotogrammi nitidi mantenendo le proporzioni originali del video per comporre tavole." },
      { title: "Studio Romanzi ed Esportazione Kindle EPUB3", desc: "Scrivi capitoli illustrati ed esporta in EPUB3 compatibile con Send to Kindle, PDF o CBZ." },
    ],
    createStepsTitle: "Come Creare Fumetti ed E-book Online in 4 Passaggi",
    createSteps: [
      "Scegli un modello di griglia, un formato webtoon o una tela vuota.",
      "Carica illustrazioni, estrai fotogrammi video o disegna direttamente con livelli e pennelli.",
      "Inserisci balloon di dialogo o avvia la traduzione OCR con IA.",
      "Esporta il tuo libro in EPUB3 per Kindle, PDF ad alta risoluzione o CBZ.",
    ],
    formatsTitle: "Formati Supportati",
    formatsInputLabel: "Importazione",
    formatsExportLabel: "Esportazione",
    convertSectionTitle: "Convertitore Universale di E-book e Fumetti",
    convertCards: [
      { title: "CBZ, CBR e PDF in EPUB3 senza Perdite", desc: "Converti archivi di fumetti e PDF in file EPUB3 nitidi e pronti per Kindle e Kobo." },
      { title: "Divisione Doppie Pagine e Ritaglio Margini", desc: "Separa automaticamente le doppie pagine e rimuove i bordi bianchi per gli schermi e-ink." },
      { title: "Ottimizzazione per Kindle e Tablet", desc: "Profili di risoluzione e compressione calibrati per Kindle Paperwhite, Oasis, Scribe e Kobo." },
      { title: "Livello Testo OCR e Traduzione IA", desc: "Estrai testo ricercabile dalle scansioni e traduci le vignette direttamente durante la conversione." },
    ],
    faq: {
      sectionTitle: "Domande Frequenti",
      items: [
        { q: "EBookCC è gratuito?", a: "Sì, la creazione di fumetti, il lettore, la divisione delle vignette e la conversione in EPUB sono gratuiti nel browser." },
        { q: "I file EPUB funzionano su Kindle?", a: "Sì, EBookCC esporta file EPUB3 standard pienamente compatibili con Amazon Send to Kindle e Kobo." },
        { q: "I miei file restano privati?", a: "L'elaborazione avviene principalmente in locale nel tuo browser per tutelare la privacy dei tuoi file." },
      ],
    },
    footerNote: "Creatore Online Gratuito di Fumetti e Manga, Traduttore IA e Convertitore Universale di E-book.",
  },
};

function getLocalizedCopy(lang: SupportedLanguage): LocalizedCopy {
  return LOCALIZED_COPY[lang] || LOCALIZED_COPY.en;
}

function getSharedSsrStyles(): string {
  return `
    <style id="ebookcc-ssr-styles">
      .seo-wrapper { max-width: 1100px; margin: 0 auto; padding: 24px 20px 60px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: #1e293b; line-height: 1.6; }
      .seo-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 32px; flex-wrap: wrap; gap: 12px; }
      .seo-brand { font-size: 22px; font-weight: 800; color: #0f172a; text-decoration: none; display: flex; align-items: center; gap: 8px; }
      .seo-brand-tag { font-size: 11px; font-weight: 600; background: #e0e7ff; color: #4338ca; padding: 2px 8px; border-radius: 6px; }
      .seo-nav { display: flex; gap: 16px; flex-wrap: wrap; }
      .seo-nav a { text-decoration: none; color: #475569; font-weight: 600; font-size: 14px; }
      .seo-nav a:hover { color: #0284c7; }
      .seo-breadcrumb { font-size: 13px; color: #64748b; margin-bottom: 16px; }
      .seo-breadcrumb a { color: #0284c7; text-decoration: none; }
      .seo-article h1 { font-size: 28px; font-weight: 800; color: #0f172a; line-height: 1.3; margin-bottom: 12px; }
      .seo-lead { font-size: 16px; color: #475569; margin-bottom: 32px; line-height: 1.7; }
      .seo-section { margin-bottom: 40px; }
      .seo-section h2 { font-size: 20px; font-weight: 700; color: #0f172a; margin-bottom: 16px; border-bottom: 2px solid #f1f5f9; padding-bottom: 8px; }
      .seo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
      .seo-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; }
      .seo-card h3 { font-size: 16px; font-weight: 700; color: #1e293b; margin-top: 0; margin-bottom: 8px; }
      .seo-card h3 a { color: inherit; text-decoration: none; }
      .seo-card p { font-size: 14px; color: #64748b; margin: 0; line-height: 1.6; }
      .seo-steps { padding-left: 20px; font-size: 15px; color: #334155; line-height: 1.8; }
      .seo-faq-item { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 12px; }
      .seo-faq-item h3 { font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 6px 0; }
      .seo-faq-item p { font-size: 14px; color: #475569; margin: 0; }
      .seo-footer { border-top: 1px solid #e2e8f0; padding-top: 24px; margin-top: 48px; font-size: 12px; color: #94a3b8; text-align: center; }
      .seo-lang-links { margin-top: 10px; line-height: 2; }
      .seo-lang-links a { color: #64748b; text-decoration: none; margin: 0 6px; }
      .seo-lang-links a:hover { text-decoration: underline; }
      @media (prefers-color-scheme: dark) {
        .seo-wrapper { color: #cbd5e1; }
        .seo-brand { color: #f8fafc; }
        .seo-article h1, .seo-section h2, .seo-card h3, .seo-faq-item h3 { color: #f1f5f9; }
        .seo-lead, .seo-card p, .seo-faq-item p { color: #94a3b8; }
        .seo-card, .seo-faq-item { background: #1e293b; border-color: #334155; }
        .seo-header, .seo-footer { border-color: #334155; }
        .seo-section h2 { border-color: #334155; }
      }
    </style>`;
}

function generateNotFoundHTML(lang: SupportedLanguage): string {
  const homeUrl = getCanonicalPath(lang, "home");
  const copy = getLocalizedCopy(lang);
  return `
    ${getSharedSsrStyles()}
    <div class="seo-wrapper">
      <header class="seo-header">
        <a href="${homeUrl}" class="seo-brand"><span>EBookCC</span></a>
      </header>
      <main>
        <article class="seo-article">
          <h1>404 - Page Not Found</h1>
          <p class="seo-lead">The page you requested does not exist on EBookCC. Return to <a href="${homeUrl}">${escapeHtml(copy.nav.home)}</a>.</p>
        </article>
      </main>
    </div>
  `;
}

/**
 * Generates rich, fully localized semantic HTML snapshot for search engine crawlers and instant first contentful paint.
 * Eliminates Soft 404 and "Crawled - currently not indexed" issues across all 12 supported languages.
 */
export function generatePrerenderedHTML(lang: SupportedLanguage, view: ViewRoute): string {
  const homeUrl = getCanonicalPath(lang, "home");
  const readUrl = getCanonicalPath(lang, "read");
  const createUrl = getCanonicalPath(lang, "create");
  const convertUrl = getCanonicalPath(lang, "convert");
  const faqUrl = getCanonicalPath(lang, "faq");

  const copy = getLocalizedCopy(lang);
  const { nav } = copy;
  const pageTitle = SEO_TITLES[lang]?.[view] || SEO_TITLES.en[view];
  const pageDesc = SEO_DESCRIPTIONS[lang]?.[view] || SEO_DESCRIPTIONS.en[view];

  const renderCards = (cards: LocalizedCard[]) =>
    cards
      .map(
        (c) => `
          <div class="seo-card">
            <h3>${escapeHtml(c.title)}</h3>
            <p>${escapeHtml(c.desc)}</p>
          </div>`
      )
      .join("");

  const renderFaqBlock = () => `
    <section class="seo-section">
      <h2>${escapeHtml(copy.faq.sectionTitle)}</h2>
      ${copy.faq.items
        .map(
          (item) => `
        <div class="seo-faq-item">
          <h3>${escapeHtml(item.q)}</h3>
          <p>${escapeHtml(item.a)}</p>
        </div>`
        )
        .join("")}
    </section>`;

  let mainBody = "";

  if (view === "create") {
    mainBody = `
      <article class="seo-article">
        <nav aria-label="Breadcrumb" class="seo-breadcrumb">
          <a href="${homeUrl}">${escapeHtml(nav.home)}</a> &gt; <span>${escapeHtml(nav.create)}</span>
        </nav>
        <h1>${escapeHtml(pageTitle)}</h1>
        <p class="seo-lead">${escapeHtml(pageDesc)}</p>

        <section class="seo-section">
          <h2>${escapeHtml(copy.createSectionTitle)}</h2>
          <div class="seo-grid">${renderCards(copy.createCards)}</div>
        </section>

        <section class="seo-section">
          <h2>${escapeHtml(copy.createStepsTitle)}</h2>
          <ol class="seo-steps">
            ${copy.createSteps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}
          </ol>
        </section>

        <section class="seo-section">
          <h2>${escapeHtml(copy.formatsTitle)}</h2>
          <p><strong>${escapeHtml(copy.formatsInputLabel)}:</strong> PNG, JPG, JPEG, WEBP, GIF, SVG, MP4, WEBM, TXT, DOCX, CBZ, CBR, PDF</p>
          <p><strong>${escapeHtml(copy.formatsExportLabel)}:</strong> Standard EPUB3 (Kindle Send-to-Kindle), PDF, CBZ, ZIP</p>
        </section>

        ${renderFaqBlock()}
      </article>
    `;
  } else if (view === "read") {
    mainBody = `
      <article class="seo-article">
        <nav aria-label="Breadcrumb" class="seo-breadcrumb">
          <a href="${homeUrl}">${escapeHtml(nav.home)}</a> &gt; <span>${escapeHtml(nav.read)}</span>
        </nav>
        <h1>${escapeHtml(pageTitle)}</h1>
        <p class="seo-lead">${escapeHtml(pageDesc)}</p>

        <section class="seo-section">
          <h2>${escapeHtml(copy.readSectionTitle)}</h2>
          <div class="seo-grid">${renderCards(copy.readCards)}</div>
        </section>

        ${renderFaqBlock()}
      </article>
    `;
  } else if (view === "convert") {
    mainBody = `
      <article class="seo-article">
        <nav aria-label="Breadcrumb" class="seo-breadcrumb">
          <a href="${homeUrl}">${escapeHtml(nav.home)}</a> &gt; <span>${escapeHtml(nav.convert)}</span>
        </nav>
        <h1>${escapeHtml(pageTitle)}</h1>
        <p class="seo-lead">${escapeHtml(pageDesc)}</p>

        <section class="seo-section">
          <h2>${escapeHtml(copy.convertSectionTitle)}</h2>
          <div class="seo-grid">${renderCards(copy.convertCards)}</div>
        </section>

        <section class="seo-section">
          <h2>${escapeHtml(copy.formatsTitle)}</h2>
          <p><strong>${escapeHtml(copy.formatsInputLabel)}:</strong> CBZ, CBR, PDF, EPUB, DOCX, TXT, PNG, JPG, WEBP, MP4, WEBM</p>
          <p><strong>${escapeHtml(copy.formatsExportLabel)}:</strong> EPUB3 (Kindle / Kobo), PDF, CBZ, ZIP</p>
        </section>

        ${renderFaqBlock()}
      </article>
    `;
  } else if (view === "faq") {
    mainBody = `
      <article class="seo-article">
        <nav aria-label="Breadcrumb" class="seo-breadcrumb">
          <a href="${homeUrl}">${escapeHtml(nav.home)}</a> &gt; <span>${escapeHtml(nav.faq)}</span>
        </nav>
        <h1>${escapeHtml(pageTitle)}</h1>
        <p class="seo-lead">${escapeHtml(pageDesc)}</p>
        ${renderFaqBlock()}
      </article>
    `;
  } else {
    mainBody = `
      <article class="seo-article">
        <h1>${escapeHtml(pageTitle)}</h1>
        <p class="seo-lead">${escapeHtml(pageDesc)}</p>

        <section class="seo-section">
          <h2>${escapeHtml(copy.homeSectionTitle)}</h2>
          <div class="seo-grid">
            <div class="seo-card">
              <h3><a href="${readUrl}">${escapeHtml(nav.read)}</a></h3>
              <p>${escapeHtml(SEO_DESCRIPTIONS[lang]?.read || SEO_DESCRIPTIONS.en.read)}</p>
            </div>
            <div class="seo-card">
              <h3><a href="${createUrl}">${escapeHtml(nav.create)}</a></h3>
              <p>${escapeHtml(SEO_DESCRIPTIONS[lang]?.create || SEO_DESCRIPTIONS.en.create)}</p>
            </div>
            <div class="seo-card">
              <h3><a href="${convertUrl}">${escapeHtml(nav.convert)}</a></h3>
              <p>${escapeHtml(SEO_DESCRIPTIONS[lang]?.convert || SEO_DESCRIPTIONS.en.convert)}</p>
            </div>
            <div class="seo-card">
              <h3><a href="${faqUrl}">${escapeHtml(nav.faq)}</a></h3>
              <p>${escapeHtml(SEO_DESCRIPTIONS[lang]?.faq || SEO_DESCRIPTIONS.en.faq)}</p>
            </div>
          </div>
        </section>

        ${renderFaqBlock()}
      </article>
    `;
  }

  const targetViewForLangLinks: ViewRoute = INDEXABLE_VIEWS.has(view) ? view : "home";
  const langLinks = SEO_LANGUAGES.map((l) => {
    const href = getCanonicalPath(l.code, targetViewForLangLinks);
    return `<a href="${href}" hreflang="${l.hreflang}">${escapeHtml(l.nativeName)}</a>`;
  }).join(" | ");

  return `
    ${getSharedSsrStyles()}
    <div class="seo-wrapper">
      <header class="seo-header">
        <a href="${homeUrl}" class="seo-brand">
          <span>EBookCC</span>
          <span class="seo-brand-tag">${escapeHtml(nav.tag)}</span>
        </a>
        <nav class="seo-nav" aria-label="Main navigation">
          <a href="${homeUrl}">${escapeHtml(nav.home)}</a>
          <a href="${readUrl}">${escapeHtml(nav.read)}</a>
          <a href="${createUrl}">${escapeHtml(nav.create)}</a>
          <a href="${convertUrl}">${escapeHtml(nav.convert)}</a>
          <a href="${faqUrl}">${escapeHtml(nav.faq)}</a>
        </nav>
      </header>

      <main>
        ${mainBody}
      </main>

      <footer class="seo-footer">
        <p>&copy; 2026 EBookCC. ${escapeHtml(copy.footerNote)}</p>
        <nav class="seo-lang-links" aria-label="Languages">
          ${langLinks}
        </nav>
      </footer>
    </div>
  `;
}
