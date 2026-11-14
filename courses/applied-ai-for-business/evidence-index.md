# Evidence index

Generated from the evidence bundles in `evidence/` and the lesson entries in `curriculum.json`; do not edit by hand. Regenerate with `npx tsx scripts/evidence-index.ts` after changing either (a test fails when this file is stale).

Every factual claim in a lesson script must cite an evidence id listed here (see the claims-and-evidence policy in `course-guidelines.md`). Summaries are in our own words; the sources are referenced, never copied. `Retrieved` is when the page was actually fetched, so time-sensitive claims need a re-check after their check-by date.

Records: 35 in 4 bundles. No record here is a platform trend record: trend research is pending (see `trend-plan.md`).

| Platform / acquisition / coverage | Records |
| --- | --- |
| web / public-web / limited-sample | 35 |

## ev-anthropic-prompt-engineering-overview-2026

- **Title:** Prompt engineering overview (Anthropic)
- **Source:** Anthropic
- **URL:** https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/overview
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Anthropic's prompt-engineering overview (the docs.anthropic.com address redirects to platform.claude.com) is a short orientation page. It assumes the reader already has a clear definition of success criteria, some way to test against them empirically and a first-draft prompt, and otherwise points to a separate guide on defining success criteria and building evaluations. It notes that not every failing criterion is best solved by prompt engineering - latency and cost, for example, may be easier to improve by choosing a different model - and hands all technique advice (clarity, examples, XML structuring, role prompting, thinking, prompt chaining) to a separate 'Prompting best practices' reference, alongside interactive tutorials. Limits: vendor documentation specific to Claude models; this overview lists techniques only by name and defers detail to other pages, and its linked GitHub tutorial was written for Claude 3 models, with the page telling readers to follow the best-practices guide where the two differ.

## ev-arxiv-brown-gpt3-few-shot-2020

- **Title:** Language Models are Few-Shot Learners
- **Source:** Tom B. Brown, Benjamin Mann, Nick Ryder, Melanie Subbiah et al. (31 authors)
- **URL:** https://arxiv.org/abs/2005.14165
- **Published:** 2020-05-28T17:29:03Z
- **Retrieved:** 2026-11-14T23:40:40.3841985+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Presents GPT-3, an autoregressive language model with 175 billion parameters (stated to be ten times larger than any earlier non-sparse language model) and evaluates it with no gradient updates or fine-tuning: the task and a few demonstrations are supplied purely as text in the prompt, the few-shot setting. It reports strong results on many NLP datasets, including translation, question answering and cloze tasks, and on tasks needing on-the-fly reasoning or adaptation such as unscrambling words, using a new word in a sentence and 3-digit arithmetic, sometimes competitive with fine-tuned systems. It also reports datasets where few-shot learning still struggles, methodological problems from training on large web corpora, and news articles that human evaluators found hard to tell from human-written ones, with societal impacts discussed. Limits: preprint; I read only the abstract page (v4, revised 22 Jul 2020), a single study on 2020 benchmarks that does not describe current models.

## ev-arxiv-ji-hallucination-nlg-survey-2022

- **Title:** Survey of Hallucination in Natural Language Generation
- **Source:** Ziwei Ji, Nayeon Lee, Rita Frieske et al. (13 authors)
- **URL:** https://arxiv.org/abs/2202.03629
- **Published:** 2022-02-08T03:55:01Z
- **Retrieved:** 2026-11-14T23:47:09.8073489+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** Reviews research on hallucination in natural language generation: deep-learning text generators, including Transformer-based language models, can produce fluent text containing unintended content, which degrades system performance and falls short of user expectations in real-world use. The survey covers metrics, mitigation methods and future directions; task-specific work on summarization, dialogue, generative question answering, data-to-text, machine translation and vision-language generation; and hallucination in large language models. The v7 introduction describes the problem as output that is nonsensical or unfaithful to the source input, and says it hinders performance and raises safety concerns, for example in medical summaries and machine translation of medicine instructions, plus privacy risk when models reproduce sensitive training data. It was published in ACM Computing Surveys (Crossref lists it online 3 Mar 2023, volume 55 issue 12), so cite the journal version as 2023, whereas the arXiv page dates v1 to 8 Feb 2022 and v7 to 14 Jul 2024. Limits: academic literature review; I read the abstract page and the opening of the v7 HTML, not the whole survey.

## ev-arxiv-kalai-why-lms-hallucinate-2025

- **Title:** Why Language Models Hallucinate
- **Source:** Adam Tauman Kalai, Ofir Nachum, Santosh S. Vempala, Edwin Zhang
- **URL:** https://arxiv.org/abs/2509.04664
- **Published:** 2025-09-04T21:26:31Z
- **Retrieved:** 2026-11-14T23:39:40.5713239+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Argues that language models hallucinate, meaning they give plausible but wrong statements instead of admitting uncertainty, because training and evaluation procedures reward guessing over acknowledging uncertainty, like a student guessing on a hard exam; the authors say this persists even in state-of-the-art systems and undermines trust. They frame hallucination as ordinary classification error: if false statements cannot be told apart from facts, pretrained models will produce some under natural statistical pressure. It then persists, they say, because most benchmarks penalise uncertain answers, so guessing improves test scores; their proposed remedy is socio-technical, changing the scoring of existing influential benchmarks rather than adding new hallucination tests. Limits: recent single-paper preprint; I read only the abstract page (v1, 4 Sep 2025), which presents an argument and statistical analysis and reports no measured hallucination rates.

## ev-arxiv-lewis-rag-2020

- **Title:** Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks
- **Source:** Patrick Lewis, Ethan Perez, Aleksandra Piktus et al. (12 authors)
- **URL:** https://arxiv.org/abs/2005.11401
- **Published:** 2020-05-22T21:34:34Z
- **Retrieved:** 2026-11-14T23:39:40.5713239+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Introduces retrieval-augmented generation (RAG): text-generation models that pair a pretrained sequence-to-sequence model (the parametric memory) with an external searchable store (the non-parametric memory), here a dense vector index of Wikipedia reached through a pretrained neural retriever. The motivation is that pretrained models hold facts in their parameters but access and manipulate them imperfectly, and giving sources for their outputs and updating their knowledge remain open problems. Two variants are compared, one conditioning on the same retrieved passages for the whole output and one allowing different passages per token; the models set state of the art on three open-domain question-answering tasks and, for generation, produced more specific, diverse and factual language than a parametric-only baseline. Limits: academic study evaluated on 2020 knowledge-intensive benchmarks with Wikipedia as the retrieval source; I read only the abstract page (v4, 12 Apr 2021, accepted at NeurIPS 2020), which does not address company documents or current chat assistants.

## ev-arxiv-ouyang-instructgpt-rlhf-2022

- **Title:** Training language models to follow instructions with human feedback
- **Source:** Long Ouyang, Jeff Wu, Xu Jiang et al. (20 authors)
- **URL:** https://arxiv.org/abs/2203.02155
- **Published:** 2022-03-04T07:04:42Z
- **Retrieved:** 2026-11-14T23:39:40.5713239+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Argues that making language models bigger does not by itself make them do what users want, since large models can be untruthful, toxic or simply unhelpful. The authors collect prompts written by labelers and submitted through an API, gather human demonstrations of the desired behaviour and fine-tune GPT-3 on them with supervised learning, then collect human rankings of model outputs and fine-tune further with reinforcement learning from human feedback, calling the result InstructGPT. In human evaluations on their prompt distribution, outputs of the 1.3-billion-parameter InstructGPT were preferred to those of the 175-billion-parameter GPT-3 despite being about 100 times smaller, with better truthfulness, less toxic output and minimal regressions on public NLP benchmarks, although simple mistakes remain. Limits: single-study preprint; I read only the abstract page (v1, 4 Mar 2022), and the results are human preference ratings on the authors' own prompt distribution.

## ev-arxiv-vaswani-attention-2017

- **Title:** Attention Is All You Need
- **Source:** Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Lukasz Kaiser, Illia Polosukhin
- **URL:** https://arxiv.org/abs/1706.03762
- **Published:** 2017-06-12T17:57:34Z
- **Retrieved:** 2026-11-14T23:39:40.5713239+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Introduces the Transformer, a network design for sequence-to-sequence tasks that relies only on attention mechanisms and drops the recurrent and convolutional layers used by the leading models of the time. The abstract reports 28.4 BLEU (a translation-quality score) on WMT 2014 English-to-German, more than 2 BLEU above the best earlier results including ensembles, and a single-model record of 41.8 BLEU on English-to-French after 3.5 days of training on eight GPUs, a small fraction of earlier training costs. It also reports that the design is more parallelizable and so faster to train, and that it carries over to English constituency parsing. Limits: preprint; I read only the abstract page (v7, revised 2 Aug 2023; v1 12 Jun 2017), which covers 2017 machine-translation benchmarks and does not mention large language models or chat assistants.

## ev-bccrt-moffatt-air-canada-2024

- **Title:** Moffatt v. Air Canada, 2024 BCCRT 149
- **Source:** Civil Resolution Tribunal of British Columbia (Tribunal Member Christopher C. Rivers)
- **URL:** https://decisions.civilresolutionbc.ca/crt/crtd/en/item/525448/index.do
- **Published:** 2024-02-14T00:00:00-08:00
- **Retrieved:** 2026-11-14T23:50:38+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Read on the tribunal's own decisions site (Small Claims file SC-2023-005609, issued 14 February 2024). A passenger who booked flights after Air Canada's website chatbot said a bereavement fare could be claimed retroactively within 90 days (a linked page on the same site said the opposite) applied to the tribunal for a partial refund after the airline refused; the member found negligent misrepresentation. The tribunal rejected Air Canada's argument that it was not liable for what its chatbot said, treating the chatbot as part of the airline's website for which the company is responsible, and saw no reason a customer should have to cross-check one part of the site against another. Air Canada also failed to prove a contractual defence because it did not supply the tariff text, and was ordered to pay C$812.02 (C$650.88 damages, C$36.14 interest, C$125 tribunal fees). Limits: a single-member small-claims decision with a modest award, and the decision notes Air Canada gave no information about the chatbot's nature, so it does not examine the underlying technology.

## ev-ec-ai-act-art3-ai-system-2026

- **Title:** Article 3: Definitions (AI Act, Regulation (EU) 2024/1689) - AI Act Service Desk
- **Source:** European Commission - AI Act Service Desk (text of Regulation (EU) 2024/1689)
- **URL:** https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-3
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** Read on the European Commission's AI Act Service Desk, whose text is based on the EUR-Lex consolidated version as at 27 July 2026 (EUR-Lex itself could not be fetched). Article 3(1) defines an 'AI system' as a machine-based system built to run with differing degrees of autonomy, possibly adapting once deployed, that works out from its inputs how to generate outputs - predictions, content, recommendations or decisions - that can affect physical or virtual environments, in pursuit of explicit or implicit objectives. The same article defines a 'provider' (develops a system, or has it developed, and places it on the market under its own name) and a 'deployer' (any body using an AI system under its authority, except for personal non-professional use), so an organisation using an AI tool at work sits on the deployer side. Article 3 is in Chapter I, which applies from 2 February 2025 under Article 113(a). Limits: this is legal text, not interpretive guidance, and the page's own summaries are labelled non-binding; point (1) is not marked as amended, whereas other definitions on the page are flagged as amended or new.

## ev-ec-ai-act-art4-ai-literacy-2026

- **Title:** Article 4: AI literacy (AI Act, Regulation (EU) 2024/1689) - AI Act Service Desk
- **Source:** European Commission - AI Act Service Desk (text of Regulation (EU) 2024/1689)
- **URL:** https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-4
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Read on the European Commission's AI Act Service Desk, whose text is based on the EUR-Lex consolidated version as at 27 July 2026 (EUR-Lex itself could not be fetched); all three paragraphs of Article 4 are marked there as amended by the Digital Omnibus on AI. Providers and deployers must take measures to support the development of AI literacy among their staff and other people who operate or use AI systems on their behalf, scaled to those people's technical knowledge, experience, education and training, the context of use and the people the systems are used on, and the article states that no specific level of literacy has to be guaranteed for any individual. The Commission and Member States must support providers and deployers, especially SMEs, and the Commission is to publish practical compliance examples, while the AI Board adopts recommendations. Article 4 sits in Chapter I, which has applied since 2 February 2025 (Article 113(a)). Limits: this is the amended wording, so it differs from the 2024 original, and the Service Desk's own summaries are labelled non-binding.

## ev-ec-ai-act-art50-transparency-2026

- **Title:** Article 50: Transparency obligations for providers and deployers of certain AI systems (AI Act) - AI Act Service Desk
- **Source:** European Commission - AI Act Service Desk (text of Regulation (EU) 2024/1689)
- **URL:** https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Read on the European Commission's AI Act Service Desk (text based on the EUR-Lex consolidated version as at 27 July 2026; EUR-Lex itself could not be fetched). Article 50 requires providers to ensure people are told when they are interacting with an AI system unless that is obvious, and providers of systems that generate synthetic audio, image, video or text to mark outputs in a machine-readable, detectable form (not required where the AI only assists standard editing or does not materially change the input). Deployers of systems that create or manipulate image, audio or video content constituting a deep fake must disclose that it is artificially generated or manipulated, with lighter disclosure for evidently artistic, satirical or fictional works, and must also disclose AI-generated text published to inform the public on matters of public interest unless it has human review or editorial control with someone holding editorial responsibility; the information must be clear and given no later than first interaction or exposure. Under Article 113 the Regulation applies from 2 August 2026 and none of its carve-outs covers Chapter IV, so Article 50 has applied since that date, except that Article 111(4), new in the consolidated text, gives providers of generative systems already on the market before 2 August 2026 until 2 December 2026 to meet the marking duty. Limits: legal text rather than guidance, and paragraph 7 (codes of practice) is flagged as amended.

## ev-ec-ai-system-definition-guidelines-2025

- **Title:** Commission Guidelines on the definition of an artificial intelligence system established by Regulation (EU) 2024/1689 (AI Act)
- **Source:** European Commission
- **URL:** https://ec.europa.eu/newsroom/dae/redirection/document/112455
- **Published:** 2025-07-29T00:00:00Z
- **Retrieved:** 2026-11-15T01:05:58.5039956+05:30
- **Bundle:** subject-sources-3; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** Non-binding European Commission guidelines (headed C(2025) 5053 final and dated 29 July 2025; the Commission's page shows first publication on 6 February 2025) on how to read the AI Act's Article 3(1) definition of an AI system, which has applied since 2 February 2025. They split the definition into seven elements (machine-based; varying autonomy; possible adaptiveness after deployment; explicit or implicit objectives; inferring from input how to generate outputs; outputs such as predictions, content, recommendations or decisions; influence on physical or virtual environments) and call the capability to infer the key condition that separates AI systems from simpler traditional software: recital 12 excludes systems based on rules defined solely by people to execute operations automatically. The techniques that enable inference are machine learning approaches that learn from data (supervised, unsupervised, self-supervised, reinforcement and deep learning) and logic- and knowledge-based approaches that reason over knowledge experts encode, such as early expert systems for medical diagnosis. Examples that fall outside include basic data processing that follows predefined explicit instructions (sorting or filtering a database, spreadsheets without AI features), classical heuristics, very simple prediction systems and long-established optimisation methods. A growing number of content generators use machine learning models. Limits: guidance on a legal definition, not a technical taxonomy; the Commission says the definition must not be applied mechanically, each system needs its own assessment, the exclusions are examples rather than a full list, and only the EU Court of Justice can interpret the Act authoritatively.

## ev-google-gemini-prompting-strategies-2026

- **Title:** Prompt design strategies (Gemini API, Google)
- **Source:** Google
- **URL:** https://aistudio.google.com/docs/prompting-strategies
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:48:03+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Google's 'Prompt design strategies' guide for Gemini (the ai.google.dev address redirects to aistudio.google.com) treats prompting as iterative and recommends clear, specific instructions with explicit constraints and response-format requirements. It recommends always including few-shot examples in a consistent format, while warning that too many examples can lead the model to overfit to them, and advises supplying context instead of assuming the model has it, splitting complex tasks into chained or aggregated prompts, and iterating by rephrasing, switching to an analogous task or reordering prompt content. For Gemini 3 it advises direct, precisely worded prompts with consistent XML or Markdown structure and long context first with the question at the end, and it recommends Google Search grounding for obscure or recent facts and code execution for arithmetic or counting. Limits: vendor documentation specific to Gemini models and subject to change, so it is guidance from the model maker rather than independent evidence of effectiveness.

## ev-google-supervised-learning-training-inference-2025

- **Title:** Supervised Learning (Introduction to Machine Learning)
- **Source:** Google for Developers - Machine Learning
- **URL:** https://developers.google.com/machine-learning/intro-to-ml/supervised
- **Published:** 2025-08-25T00:00:00Z
- **Retrieved:** 2026-11-14T23:47:09.8073489+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** This page of Google's introductory ML course (footer: last updated 25 Aug 2025) describes the supervised-learning workflow as data, model, training, evaluating and inference. A model is a set of numbers capturing the relationship between input features and an output label. Training means repeatedly comparing the model's predictions with known labels, measuring the gap (the loss) and adjusting the model until it predicts well on data it has not seen; evaluation checks how well it learned by comparing predictions on labelled data with the true values; inference is the later step of using the trained model to predict on new, unlabelled examples, so training and inference are separate phases. It also stresses that dataset size and diversity both matter: a century of July-only data would predict January rainfall poorly. Limits: vendor educational material on classic supervised learning; it does not itself explain how generative models are built.

## ev-google-what-is-machine-learning-2026

- **Title:** What is Machine Learning? (Introduction to Machine Learning)
- **Source:** Google for Developers - Machine Learning
- **URL:** https://developers.google.com/machine-learning/intro-to-ml/what-is-ml
- **Published:** 2026-01-27T00:00:00Z
- **Retrieved:** 2026-11-14T23:47:09.8073489+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** Google's introductory ML course (page footer: last updated 27 Jan 2026) defines machine learning as training a piece of software, called a model, to make useful predictions or generate content (text, images, audio, video) from data. Its rainfall example contrasts a traditional approach, where engineers build a physics-based simulation of the atmosphere, with an ML approach, where a model is fed large amounts of weather data until it learns the relationship between weather patterns and rain and then predicts from current data. It groups ML systems into supervised, unsupervised, reinforcement learning and generative AI, and separates regression (predicts a number) from classification (predicts a category). Generative AI is described as models that create new content from user input, first trained to mimic their training data without labelled answers and sometimes tuned further with supervised or reinforcement learning. Limits: vendor educational material, deliberately simplified, with several examples drawn from Google's own models.

## ev-hbs-dellacqua-jagged-frontier-2023

- **Title:** Navigating the Jagged Technological Frontier: Field Experimental Evidence of the Effects of AI on Knowledge Worker Productivity and Quality (HBS Working Paper 24-013)
- **Source:** Fabrizio Dell'Acqua, Edward McFowland III, Ethan Mollick, Hila Lifshitz-Assaf, Katherine C. Kellogg, Saran Rajendran, Lisa Krayer, François Candelon, Karim R. Lakhani
- **URL:** https://mitsloan.mit.edu/sites/default/files/2023-10/SSRN-id4573321.pdf
- **Published:** 2023-09-22T00:00:00Z
- **Retrieved:** 2026-11-14T23:46:35+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Read from an MIT Sloan-hosted PDF of Harvard Business School Working Paper 24-013 (version dated 22 September 2023), because the HBS and SSRN pages returned HTTP 403. The preregistered experiment with Boston Consulting Group involved 758 consultants (about 7% of its individual-contributor consultants), who after a baseline task were randomly assigned to no AI, GPT-4, or GPT-4 plus a prompt-engineering overview. On 18 realistic tasks inside the AI frontier, AI users completed 12.2% more tasks, 25.1% faster, with over 40% higher quality, and below-average performers gained 43% against 17% for above-average ones; on one task deliberately designed to sit outside the frontier, AI users were 19 percentage points less likely to be correct (about 84.5% of the control group against 60% and 70% in the two AI arms). The authors also describe two usage patterns, 'Centaurs' who divide work with the AI and 'Cyborgs' who interleave with it continuously. Limits: a working-paper version, a single study at one firm with BCG staff among the authors, and the outside-the-frontier result rests on one task.

## ev-ico-ai-data-protection-guidance-2023

- **Title:** Guidance on AI and data protection (ICO)
- **Source:** UK Information Commissioner's Office (ICO)
- **URL:** https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/artificial-intelligence/guidance-on-ai-and-data-protection/
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** The ICO's 'Guidance on AI and data protection' page says the guidance was updated on 15 March 2023, after industry requests to clarify what fairness requires of AI, and that it is organised around data protection principles. The update summary points to chapters on accountability and governance (including new content on what to consider in a data protection impact assessment), transparency, lawfulness (covering inferences, affinity groups and special category data), accuracy and statistical accuracy, and fairness, plus an annex on fairness across the AI lifecycle. The fairness chapter covers bias mitigation and key questions on solely automated decision-making under Article 22 of the UK GDPR. A banner states that, because of changes made by the Data (Use and Access) Act, the guidance is under review and may change. Limits: the fetched page summarises the 2023 changes rather than reproducing the full chapters, so it shows which topics the ICO expects organisations to address, not the detailed requirements, and it predates the ICO's 2024 generative-AI consultation.

## ev-ico-genai-accuracy-2024

- **Title:** ICO response to the consultation series on generative AI: Accuracy of training data and model outputs
- **Source:** UK Information Commissioner's Office (ICO)
- **URL:** https://ico.org.uk/about-the-ico/what-we-do/our-work-on-artificial-intelligence/response-to-the-consultation-series-on-generative-ai/accuracy-of-training-data-and-model-outputs/
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:51:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** This chapter of the UK Information Commissioner's Office response to its 2024 generative-AI consultation series says its position on the accuracy principle is largely unchanged. The ICO ties the accuracy a generative-AI system needs to its purpose: producing non-factual output as inspiration carries different requirements from relying on outputs as facts. It expects developers to assess and communicate the risk of incorrect or unexpected outputs and to give clear information about a tool's statistical accuracy and intended use, for example by labelling outputs as AI-generated or not necessarily accurate, or by showing reliability indicators such as confidence scores. The ICO accepts that accurate training data will not stop hallucination but says it narrows the margin of error, and notes that respondents agreed accuracy matters but split on whether developers or deployers should carry the main responsibility for securing and explaining it. Limits: a regulator's policy position summarising a consultation, not binding rules, and the page shows no publication date.

## ev-meta-content-library-api-2026

- **Title:** Meta Content Library and API
- **Source:** Meta for Developers
- **URL:** https://developers.facebook.com/docs/content-library-and-api/
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:47:18.193+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Meta's overview of Meta Content Library (a web tool for exploring public Facebook and Instagram content, with search, filters and producer lists) and Content Library API (queries Meta's public content archive with Python or R inside Meta's Secure Research Environment or an approved third-party cleanroom; eight endpoints and over 100 data fields; Instagram accounts, posts and comments; Facebook Pages, posts, Marketplace listings, comments, profiles, groups and events; up to 100,000 results per query; asynchronous search). Both are controlled-access environments described for researchers. The public data subset can be downloaded only in the Content Library interface, and only after approval by ICPSR or CASD and acceptance of Meta's research-tools terms; research outputs such as code, figures, tables and statistics can be exported under agreed terms. Limits: overview only; who is eligible (a commercial course publisher may not be), the application steps and any cost are on the Get Access page, which I did not fetch, so eligibility is to verify.

## ev-meta-instagram-hashtag-search-2026

- **Title:** Hashtag Search (Instagram Platform)
- **Source:** Meta for Developers
- **URL:** https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/hashtag-search
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:47:18.722+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Meta's page for Hashtag Search, an official Instagram Platform API (available through Instagram API with Facebook Login and with Unified Login) that finds public Instagram media tagged with a hashtag. Stated limits: an Instagram Business or Creator account can query at most 30 unique hashtags in any rolling 7 days, and reading a hashtag's recent_media or top_media counts as querying it; emoji hashtags, Stories hashtags and hashtags Meta deems sensitive are not supported; media found this way cannot be commented on. Using it needs App Review approval for the Instagram Public Content Access feature and the instagram_basic permission. Endpoints named: ig_hashtag_search, the hashtag node, top_media, recent_media and recently_searched_hashtags; media_url is withheld for some videos and reels. Limits: overview page only; the per-endpoint field lists (for example whether like or comment counts come back), retention terms and whether a course publisher would pass App Review were not read and are to verify. The page redirected from the /docs/ address to the /documentation/ address.

## ev-nber-brynjolfsson-genai-at-work-2023

- **Title:** Generative AI at Work (NBER Working Paper 31161)
- **Source:** Erik Brynjolfsson, Danielle Li and Lindsey R. Raymond (NBER)
- **URL:** https://www.nber.org/papers/w31161
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** The NBER abstract page for Working Paper 31161 (issue date April 2023, revised November 2023) studies the staggered introduction of a generative-AI conversational assistant using data on 5,179 customer-support agents. Agents given the tool resolved 14% more issues per hour on average; the gain was 34% for novice and low-skilled agents but minimal for experienced, highly skilled ones. The authors give suggestive evidence that the tool transmits the working practices of stronger agents to newer ones and shortens their learning curve, and they report improved customer sentiment, higher employee retention and possible worker learning. The page also lists the published version in The Quarterly Journal of Economics, volume 140, issue 2, pages 889-942 (2025). Limits: only the abstract page was read, and the evidence comes from one customer-support setting with a single AI assistant, so effects may not transfer to other tasks.

## ev-nist-ai-600-1-genai-profile-2024

- **Title:** Artificial Intelligence Risk Management Framework: Generative Artificial Intelligence Profile, NIST AI 600-1
- **Source:** National Institute of Standards and Technology (NIST); Autio, Schwartz, Dunietz, Jain, Stanley, Tabassi, Hall and Roberts
- **URL:** https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf
- **Published:** 2024-07-26T00:00:00Z
- **Retrieved:** 2026-11-14T23:47:09.8073489+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** The Generative AI Profile (released 26 Jul 2024) is a cross-sectoral companion to the AI RMF, prepared under US Executive Order 14110. A footnote adopts the order's definition of generative AI: models that imitate the structure and characteristics of their input data to produce derived synthetic content such as images, video, audio, text and other digital content, with the profile mainly meaning generative foundation models. Section 2 names twelve risks that are new or made worse by generative AI: CBRN information or capabilities; confabulation (confident but false output, colloquially called hallucination); dangerous, violent or hateful content; data privacy; environmental impacts; harmful bias or homogenization; human-AI configuration (for example over-reliance or anthropomorphizing); information integrity; information security; intellectual property; obscene, degrading and/or abusive content; and value chain and component integration. Section 3 lists suggested actions tied to the AI RMF functions (govern, map, measure, manage), centred on governance, content provenance, pre-deployment testing and incident disclosure. Limits: voluntary US guidance limited to risks with an existing evidence base in 2024; the profile itself says later revisions will add risks and actions.

## ev-nist-ai-rmf-1-0-2023

- **Title:** Artificial Intelligence Risk Management Framework (AI RMF 1.0), NIST AI 100-1
- **Source:** National Institute of Standards and Technology (NIST); cited by NIST as Tabassi, E. (2023)
- **URL:** https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf
- **Published:** 2023-01-26T00:00:00Z
- **Retrieved:** 2026-11-14T23:43:23.9718121+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** NIST's AI Risk Management Framework 1.0 (released 26 Jan 2023) says in its Executive Summary that it treats an AI system as an engineered or machine-based system that, for a given set of objectives, produces outputs such as predictions, recommendations or decisions influencing real or virtual environments, designed to run with varying levels of autonomy; it notes the wording is adapted from the 2019 OECD Recommendation and ISO/IEC 22989:2022. It argues AI risk differs from traditional software risk because systems may be trained on data that shifts over time, complex deployments make failures hard to detect, and AI is socio-technical, shaped by how people use it. The framework is voluntary, non-sector-specific and use-case agnostic; it lists seven characteristics of trustworthy AI (valid and reliable; safe; secure and resilient; accountable and transparent; explainable and interpretable; privacy-enhanced; fair with harmful bias managed) and a Core of four functions (Govern, Map, Measure, Manage). Limits: voluntary US guidance rather than regulation, and NIST's AI RMF web page states that version 1.0 is being revised, so check for a newer edition before presenting it as current.

## ev-oecd-ai-system-definition-2024

- **Title:** Recommendation of the Council on Artificial Intelligence (OECD/LEGAL/0449)
- **Source:** Organisation for Economic Co-operation and Development (OECD)
- **URL:** https://legalinstruments.oecd.org/en/instruments/OECD-LEGAL-0449
- **Published:** 2024-05-03T00:00:00Z
- **Retrieved:** 2026-11-14T23:44:12.2954845+05:30
- **Bundle:** subject-sources-1; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** Official text of the OECD Council Recommendation on AI (adopted 22 May 2019, definition revised 8 Nov 2023, further revised 3 May 2024), described as the first intergovernmental standard on AI. Section I defines an AI system as a machine-based system that pursues explicit or implicit objectives and infers, from the input it receives, how to generate outputs (predictions, content, recommendations or decisions) able to influence physical or virtual environments; systems differ in their autonomy and in how far they adapt after deployment. The background notes explain the 2023 edits: objectives may be implicit, inputs may come from humans or machines, 'content' was added so generative AI is clearly in scope, and 'real' became 'physical'; the 2024 revision added attention to misinformation, information integrity and misuse in the generative AI context. The Recommendation also sets five values-based principles (inclusive growth and well-being; human rights, democratic values, fairness and privacy; transparency and explainability; robustness, security and safety; accountability) and five policy recommendations for governments. Limits: a high-level policy definition, not a technical one; I read it via the instrument's PDF print (legalinstruments.oecd.org/api/print?ids=648&lang=en) because the interactive page would not load for my fetch tool.

## ev-oecd-ai-system-explanatory-memorandum-2024

- **Title:** Explanatory memorandum on the updated OECD definition of an AI system (OECD Artificial Intelligence Papers, No. 8)
- **Source:** Organisation for Economic Co-operation and Development (OECD); prepared by Karine Perset with Lucia Russo, Luis Aranda, Yuki Yokomori and Gallia Daor
- **URL:** https://www.oecd.org/content/dam/oecd/en/publications/reports/2024/03/explanatory-memorandum-on-the-updated-oecd-definition-of-an-ai-system_3c815e51/623da898-en.pdf
- **Published:** 2024-03-01T00:00:00Z
- **Retrieved:** 2026-11-15T01:05:59.5030315+05:30
- **Bundle:** subject-sources-3; public-web; limited-sample
- **Cited by lesson entries:** ai-ml-genai-in-plain-language
- **What it supports:** OECD Artificial Intelligence Papers No. 8 (March 2024; approved by the OECD Committee on Digital Economy Policy on 15 December 2023): an explanatory note that accompanies, but is not part of, the revised AI-system definition in the OECD AI Principles. It restates the definition (a machine-based system that, for explicit or implicit objectives, infers from the input it receives how to generate outputs such as predictions, content, recommendations or decisions that can influence physical or virtual environments, with systems varying in autonomy and adaptiveness after deployment) and says the topics typically covered by the term 'AI' include techniques such as machine learning and knowledge-based approaches. Machine learning is described as techniques that let machines improve and usually build models automatically from training data rather than from explicit human instructions; symbolic or knowledge-based systems instead infer from logical or probabilistic representations written by people or machines, and models can also be built by hand. Objectives can be explicit, implicit in human-specified rules, or implicit in training data. Content generation became its own output category because generative AI had grown so important. The memo calls the definition inclusive, covering simple to complex systems, and says extra criteria may be needed to narrow it for a given use. Limits: an explanatory policy paper, not a technical taxonomy; it draws the edge between AI and ordinary software less sharply than the EU guidelines do (rule-driven systems can fall inside it); the OECD web page refused my fetch tool, so I read the official PDF.

## ev-openai-prompt-engineering-2026

- **Title:** Prompt engineering (OpenAI API guide)
- **Source:** OpenAI
- **URL:** https://developers.openai.com/api/docs/guides/prompt-engineering
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:48:03+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** OpenAI's API prompt-engineering guide (the platform.openai.com address redirects to developers.openai.com) defines prompt engineering as writing instructions so a model consistently produces content that meets requirements, and stresses that output is non-deterministic and that different model types, and even different snapshots of one model family, can respond differently. It therefore advises pinning production applications to a specific model snapshot and building tests and evaluation suites that measure prompt behaviour, and storing production prompts in code with tests and staged rollout. Its techniques include giving instructions at different authority levels through developer versus user messages, structuring prompts with Markdown headings and XML tags into identity, instructions, examples and context sections, few-shot examples that show a diverse range of inputs and desired outputs, and adding relevant context (retrieval) while planning for context-window limits. Limits: vendor documentation aimed at API developers, tied to OpenAI models and updated frequently, so it is guidance from the model maker rather than independent evidence that the techniques work.

## ev-owasp-llm01-prompt-injection-2025

- **Title:** LLM01:2025 Prompt Injection - OWASP Top 10 for LLM Applications
- **Source:** OWASP GenAI Security Project
- **URL:** https://genai.owasp.org/llmrisk/llm01-prompt-injection/
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:39:34+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** This entry in the 2025 edition of the OWASP Top 10 for LLM Applications (the edition the OWASP GenAI site lists as current) defines prompt injection as input that changes an LLM's behaviour or output in unintended ways, including content a human cannot see so long as the model parses it. It distinguishes direct injection (the user's own prompt) from indirect injection (instructions hidden in external content such as websites or files) and lists consequences such as disclosure of sensitive information or system prompts, manipulated outputs or decisions, unauthorised use of connected functions and command execution in linked systems. OWASP says retrieval-augmented generation and fine-tuning do not fully prevent it and that fool-proof prevention is unclear, so it recommends layered mitigations: constrain the model's role, validate output formats, filter inputs and outputs, apply least privilege, require human approval for high-risk actions, segregate untrusted content and run adversarial testing. Its example scenarios include a summarised web page carrying hidden instructions and a CV containing split prompts that sway an AI screening result. Limits: a security-community risk catalogue for builders of LLM applications rather than empirical incident data, and the page shows no publication date.

## ev-owasp-llm02-sensitive-info-2025

- **Title:** LLM02:2025 Sensitive Information Disclosure - OWASP Top 10 for LLM Applications
- **Source:** OWASP GenAI Security Project
- **URL:** https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/
- **Published:** not shown on the page
- **Retrieved:** 2026-11-14T23:53:35+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** This entry in the 2025 OWASP Top 10 for LLM Applications warns that LLMs embedded in applications can expose personal data, financial and health details, confidential business data, credentials, legal documents and proprietary model information through their outputs. It lists PII leakage, exposure of proprietary algorithms (citing the 'Proof Pudding' case, CVE-2019-20634) and disclosure of sensitive business data as typical failures, and gives scenarios such as one user receiving another user's personal data because of weak sanitisation, an attacker bypassing input filters, and sensitive data negligently included in training. Recommended controls span data sanitisation and input validation, least-privilege access and restricted data sources, privacy techniques (federated learning, differential privacy, tokenisation and redaction), clear retention and opt-out policies, and user education not to enter sensitive information. OWASP cautions that prompt-level restrictions on what a model may reveal can be bypassed, for example by prompt injection. Limits: a risk catalogue rather than empirical incident data, and the page shows no publication date.

## ev-science-noy-zhang-chatgpt-writing-2023

- **Title:** Experimental evidence on the productivity effects of generative artificial intelligence
- **Source:** Shakked Noy and Whitney Zhang (MIT Department of Economics)
- **URL:** https://pubmed.ncbi.nlm.nih.gov/37440646/
- **Published:** 2023-07-14T00:00:00Z
- **Retrieved:** 2026-11-14T23:43:37+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** This is the PubMed record (US National Library of Medicine) for Noy and Zhang's paper in Science, volume 381, issue 6654, pages 187-192, dated 14 July 2023; it was read through NCBI's E-utilities because science.org returned HTTP 403. In a preregistered online experiment, 453 college-educated professionals completed occupation-specific, incentivised mid-level writing tasks, and half were randomly exposed to ChatGPT. ChatGPT cut average task time by 40% and lifted output quality by 18%, narrowed the gap between workers, and left exposed workers twice as likely to report using it in their real job two weeks later (1.6 times as likely after two months). Limits: a single online experiment on short writing tasks rather than a workplace rollout, only the abstract was read, and an earlier MIT working-paper version (March 2023) reported 444 participants and effects in standard deviations, so cite the published figures.

## ev-sdny-mata-v-avianca-sanctions-2023

- **Title:** Mata v. Avianca, Inc., No. 22-cv-1461 (PKC) (S.D.N.Y. June 22, 2023) - Opinion and Order on Sanctions
- **Source:** United States District Court, Southern District of New York (Judge P. Kevin Castel)
- **URL:** https://storage.courtlistener.com/recap/gov.uscourts.nysd.575368/gov.uscourts.nysd.575368.54.0_3.pdf
- **Published:** 2023-06-22T00:00:00-04:00
- **Retrieved:** 2026-11-14T23:44:30+05:30
- **Bundle:** subject-sources-2; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Read from the CourtListener (RECAP) copy of Document 54 in the court record. Judge Castel found that two lawyers and their firm filed non-existent judicial opinions, with fake quotes and citations generated by ChatGPT, and stood by them after the court questioned them; he said using a reliable AI tool is not inherently improper but that Rule 11 makes lawyers gatekeepers for the accuracy of their filings. He found subjective bad faith by both individual lawyers (one signed without reading any cited case; the researching lawyer consciously avoided confirming the cases were fake, had asked ChatGPT whether one was real and was told it was, and did not disclose the ChatGPT use in the 25 April affidavit) and held the firm jointly responsible. Sanctions were a US$5,000 penalty imposed jointly and severally plus letters to the client and to each judge falsely named as an opinion's author; the court declined to compel an apology, and no fee award was made because opposing counsel had not asked for one. Limits: a single first-instance sanctions ruling on one set of facts, and the account of events is the court's own findings.

## ev-youtube-api-developer-policies-2026

- **Title:** YouTube API Services Developer Policies
- **Source:** Google / YouTube API Services
- **URL:** https://developers.google.com/youtube/terms/developer-policies
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:49:46.0791519+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** The binding rules for any app that calls YouTube API Services, read from the page's full plain-text rendering (about 94,000 characters; I read the section list, III.E.4, III.E.6, the attribution paragraphs, III.L and the definition of Non-Authorized Data). III.E.4: data an app can fetch without user credentials, such as with an API key, is Non-Authorized Data; an app may store only limited amounts of it, temporarily, for no more than 30 calendar days and must then delete or refresh it, and statistics from Non-Authorized access must not be kept beyond 30 days; stored data must be kept consistent with what the API currently returns, and displayed data must be the latest available (older data only if shown accurately in time). Longer storage of statistics is possible only for user-authorised data, with the authorisation re-checked every 30 days. III.E.6 forbids scraping YouTube or Google applications or using scraped YouTube data. The branding paragraphs require YouTube brand features and attribution wherever YouTube content is shown, kept separate from other sources and not obscured in embedded players. III.D.3 says a larger quota needs an API compliance audit. III.L (derived metrics and extra data storage) applies only to audited developers who applied for it, from 1 June 2026, with allowances on a separate page. Limits: legal text, not legal advice; I did not read III.G (commercial use), III.I (additional prohibitions) or the separate allowances page, and the policies can change.

## ev-youtube-quota-cost-page-2026

- **Title:** YouTube Data API: quota cost per API method (determine_quota_cost)
- **Source:** Google for Developers (YouTube Data API documentation)
- **URL:** https://developers.google.com/youtube/data/determine_quota_cost
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:47:19.266+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Official quota table for the YouTube Data API. Every request, including an invalid one, costs at least one quota point. A project that enables the API starts with a default allocation of 100 search.list calls per day, 100 videos.insert calls per day and 10,000 units per day shared by all other methods; daily quotas reset at midnight Pacific Time. search.list and videos.insert have their own buckets: each call costs 1 against a limit of 100 per day, and every extra page of results costs again. In the per-method table, list calls such as videos.list, channels.list, commentThreads.list and videoCategories.list cost 1 unit, while writes cost more (for example captions.insert 400). Limits: these are the default allocations printed on the page on the capture date; a project's real quota is shown in the Google Cloud console, quotas can change, and the page says nothing about billing or about raising the quota (the Developer Policies page covers that). The page redirected from the /youtube/v3/ address to the /youtube/data/ address.

## ev-youtube-search-list-reference-2026

- **Title:** YouTube Data API: search.list reference
- **Source:** Google for Developers (YouTube Data API documentation)
- **URL:** https://developers.google.com/youtube/data/reference/rest/v3/search/list
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:47:17.652+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Official reference for search.list (GET https://www.googleapis.com/youtube/v3/search). The part parameter is required and must be snippet. Optional parameters read: q (the query; it supports | for OR and - for NOT), type (video, channel or playlist), maxResults (0 to 50, default 5, with a note that a page can hold fewer items than asked, so follow nextPageToken), order (relevance is the default; date, rating, title, videoCount and viewCount also exist), pageToken, publishedAfter and publishedBefore (RFC 3339), regionCode (ISO 3166-1 alpha-2), relevanceLanguage (ISO 639-1; other languages can still appear), safeSearch (moderate by default), videoDuration (any, short under 4 minutes, medium 4 to 20 minutes inclusive, long over 20 minutes; needs type=video) and videoCategoryId. It warns that any order other than relevance, especially combined with publishedAfter or publishedBefore, can return a smaller or incomplete result set, that date ordering can lag because of search-index delays, and that results for a channel filter are capped at 500 videos. A call counts as one of the 100 search calls per day. The response includes nextPageToken, regionCode (default US) and pageInfo, whose totalResults is only an approximation. Limits: documentation only, no live call was made; I read the page in three parts (the code samples at the end were not read), and the field list of the search result resource is on a different page that I did not fetch.

## ev-youtube-video-resource-fields-2026

- **Title:** YouTube Data API: video resource representation (videos)
- **Source:** Google for Developers (YouTube Data API documentation)
- **URL:** https://developers.google.com/youtube/data/reference/rest/v3/videos
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:50:34.7932067+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Representation of the video resource, read through the page's plain-text rendering with a script that pulled out field names and types rather than reading the whole page. snippet carries publishedAt (datetime), channelId, title, description, thumbnails, channelTitle, tags, categoryId, liveBroadcastContent, defaultLanguage, localized and defaultAudioLanguage. contentDetails carries duration, dimension, definition, caption, licensedContent, regionRestriction and contentRating. statistics carries viewCount, likeCount, dislikeCount, favoriteCount and commentCount, all typed as strings. paidProductPlacementDetails carries hasPaidProductPlacement, and the resource also has player and topicDetails. There is no share-count field. Limits: field names and types only; their semantics (for example when a like or comment count is withheld, or the exact duration format) were not read and are to verify on the first live response.

## ev-youtube-videos-list-reference-2026

- **Title:** YouTube Data API: videos.list reference
- **Source:** Google for Developers (YouTube Data API documentation)
- **URL:** https://developers.google.com/youtube/data/reference/rest/v3/videos/list
- **Published:** not shown on the page
- **Retrieved:** 2026-11-15T00:47:19.816+05:30
- **Bundle:** trend-plan-sources; public-web; limited-sample
- **Cited by lesson entries:** none yet (available for loop 3)
- **What it supports:** Official reference for videos.list (GET https://www.googleapis.com/youtube/v3/videos), which costs 1 unit per call. The part parameter is required and may name snippet, contentDetails, statistics, topicDetails, paidProductPlacementDetails, player, status, localizations, liveStreamingDetails and others. Exactly one filter is required: chart (mostPopular, optionally with regionCode and videoCategoryId), id (a comma-separated list of video IDs) or myRating (needs authorisation). With id, maxResults and pageToken are not supported. Optional hl localises snippet text; maxHeight and maxWidth shape the embedded player. The response is a videoListResponse whose items are video resources. Limits: I read only the first part of the page (about 8,000 characters), so the response properties, error codes and any cap on the number of IDs per call were not read; a limit of 50 IDs per call is an assumption to verify. No live call was made.
