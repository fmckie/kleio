<p align="center">
  <img src="gg-app/src-tauri/icons/kleio/128x128@2x.png" alt="" width="112">
</p>

<h1 align="center">Kleio</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <strong>한국어</strong> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a>
</p>

<p align="center"><sub>이 문서는 번역본이에요. 원본은 영어 README이고, 고칠 곳을 알려 주시면 언제나 환영이에요.</sub></p>

<p align="center">
  <strong>모든 AI를 앱 하나에. 운전대는 내 손에.</strong>
</p>

<p align="center">
  채팅하고, 코드를 쓰고, 영상을 만들고, 큰 작업을 맡기고, 전문가 팀을 꾸리고,<br>
  이 모든 걸 말로 상의하세요. 내 Mac에서, 내가 고른 AI로요.
</p>

<p align="center">
  <a href="https://github.com/fmckie/kleio/releases/latest"><img src="https://img.shields.io/github/v/release/fmckie/kleio?display_name=release&style=for-the-badge&label=Download%20for%20Mac&labelColor=1a0a0d&color=b31d30" alt="Mac용 Kleio 최신 버전 다운로드"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Open%20source-MIT-b31d30?style=for-the-badge&labelColor=1a0a0d" alt="MIT 라이선스로 공개된 오픈 소스"></a>
</p>

<p align="center">
  <img src="docs/screenshots/kleio-home.png" alt="Kleio의 홈 화면: 진홍빛 연기 위로 기둥 모양의 K와 Kleio라는 이름이 보이고, Chat, Code, Motion, Goals, Specialists, Voice agent 버튼이 있는 모습" width="100%">
</p>

<p align="center">
  <a href="#모든-기기에서-하나의-kleio">내 기기</a> ·
  <a href="#전문가-내가-쉬는-동안에도-일하는-팀">전문가(Specialists)</a> ·
  <a href="#코딩-일은-맡기고-모든-단계를-지켜보세요">코딩(Code)</a> ·
  <a href="#모션과-목표">모션(Motion)과 목표(Goals)</a> ·
  <a href="#음성-에이전트-내-작업에-전화를-걸어-보세요">음성 에이전트(Voice agent)</a> ·
  <a href="#채팅-바로-쓸-수-있는-답">채팅(Chat)</a> ·
  <a href="#ai는-내가-골라요">AI 선택</a> ·
  <a href="#설치하기">설치하기</a>
</p>

<p align="center">
  📱 <strong>iPhone용 Kleio가 곧 출시돼요.</strong> <a href="#iphone용-kleio-곧-출시-예정">살펴보기</a>
</p>

지금은 채팅용 AI 앱, 코딩용 앱, 영상 제작용 앱이 따로 필요하고, 앱마다 처음부터 다시 시작해야
해요. **Kleio는 이 모든 걸 Mac 앱 하나로 해내는 AI 하네스예요.** 쓰고 있는 AI를
연결하고 필요한 걸 Kleio에게 말하세요. 궁금한 걸 조사하고, 앱을 만들고, 영상을 제작하고,
Grok Bot처럼 AI 도우미 팀을 운영할 수 있어요. Kleio는 나를 기억하고, AI는 언제든 바꿀
수 있어요. 무료이고 오픈 소스예요.

## 왜 Kleio인가요?

Claude 앱에서는 Claude를, Codex에서는 OpenAI를 쓰게 돼요. 그 회사가 짜 놓은 틀 안에서 지내야 하고,
사용량은 금방 바닥나요. **Kleio를 쓰면 다시 내가 운전석에 앉아요.**

- **원하는 AI를 연결하세요.** 지원되는 계정으로 로그인하거나, API 키를 추가하거나, 내 Mac에서 모델을
  직접 실행할 수 있어요.
- **일마다 알맞은 AI를 고르세요.** 채팅, 코딩 세션, 전문가마다 서로 다른 AI를 쓸 수 있어요. 언제든
  바꿔도 돼요.
- **완성된 결과를 받으세요.** Kleio가 코드를 고치고 테스트를 돌려요. 영상을 렌더링하고, 보고서를
  올리고, 내 손이 필요한 일을 알려 줘요.
- **내 Mac에 보관하세요.** 채팅과 기억은 내 Mac에 저장돼요. 어떤 AI가 내 메시지를 볼지는 내가 정해요.
- **주인이 되세요.** Kleio는 MIT 라이선스로 공개돼 있어요. 읽어 보고, 고치고, 내 것으로 만드세요.

## 모든 기기에서, 하나의 Kleio

Kleio는 **셀프 호스팅** 방식이라 내가 가진 Mac에서 돌아가요. Kleio 클라우드도, Kleio 계정도 없어요.
그 Mac이 일을 하고 채팅과 파일, 기억을 보관해요. 다른 기기는 그 Mac에 연결되니까, 어디에 있든 똑같은
Kleio예요.

| 기기                                                      | 쓰임새                                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Mac mini** 또는 늘 켜 두는 Mac                          | Kleio의 집이에요. 늘 깨어 있어서 전문가들이 제시간에 일하고, 오래 걸리는 작업은 자는 동안 끝나요     |
| **노트북** (필요하다면)                                   | 집을 떠나 있을 때도 앱의 모든 기능을 써요. 작업을 시작하고 덮개를 닫으면 집에 있는 Mac이 이어서 해요 |
| **iPhone** ([곧 출시 예정](#iphone용-kleio-곧-출시-예정)) | 주머니 속의 Kleio예요. 끝난 일을 확인하고, 질문에 답하고, 새 일을 시작해요                           |

왜 이렇게 구성할까요?

- **내가 멈춰도 일은 멈추지 않아요.** 노트북은 덮으면 잠들어요. Mac mini는 밤낮으로 켜 둘 수 있어요.
- **동기화할 것이 없어요.** 노트북에서 채팅을 시작하고 휴대폰에서 이어 가세요. 같은 채팅이고, 파일도
  전문가도 기억도 그대로예요.
- **내 것은 계속 내 것이에요.** 모든 것은 내 Mac에 보관되고, 다른 기기와의 연결은 종단간 암호화돼요.

**Mac이 한 대뿐인가요?** 그거면 충분해요. Kleio는 그 Mac 하나로 돌아가고, Mac이 깨어 있으면 언제든
일해요. 덮개를 닫아도 일이 계속되길 바란다면 [두 번째 Mac을 연결](#설치하기)하면 돼요.

## 전문가: 내가 쉬는 동안에도 일하는 팀

<p align="center">
  <img src="docs/screenshots/kleio-specialists.webp" alt="전문가들의 신전: 받침대 위에 작은 캐릭터 일곱이 있고, Courier는 일하는 중, Ledger는 도움을 청하는 중, Gardener는 자는 중인 모습" width="100%">
</p>

전문가마다 이름과 할 일을 평소 말하듯이 적어 주세요. 예를 들면 이렇게요.
_"평일마다 7시 30분에 가장 중요한 뉴스 세 가지를 보내 줘."_ 일정은 Kleio가 알아서 잡아요. 중요할 때만
알려 달라고 해도 돼요.

여기서부터가 재미있어요. **전문가마다 AI를 따로 정할 수 있어요.** 자료 조사 담당은 프라이빗 모델로,
글쓰기 담당은 Claude로 돌려 보세요.

### 그룹 채팅에 모아 보세요

<p align="center">
  <img src="docs/screenshots/kleio-group-chat.webp" alt="팀 회식을 계획하는 그룹 채팅: Ledger가 후보들이 예산에 맞는지 확인한 뒤 Quill에게 넘기고, Quill이 초대장을 쓰고 있는 모습" width="100%">
</p>

한 번만 부탁하면 전문가들이 서로 일을 넘겨 가며 진행해요. 이 화면에서는 Scout가 식당을 찾았고, Ledger가
예산에 맞는지 확인했고, Quill이 초대장을 쓰고 있어요. 한 방에 전문가가 여덟 명까지 들어갈 수 있어요.

## 코딩: 일은 맡기고, 모든 단계를 지켜보세요

<p align="center">
  <img src="docs/screenshots/kleio-code.webp" alt="코딩 세션: Kleio가 이중 결제 문제를 어떻게 고쳤는지 설명하고, 거쳐 온 일곱 단계를 나열하고, 바뀐 줄을 대화 옆에 보여 주는 모습" width="100%">
</p>

Kleio에게 프로젝트를 알려 주고 원하는 것을 말하세요. 코드를 읽고, 수정하고, 검사를 돌려요.

- **무엇이 바뀌었는지 정확히 보세요.** 변경 사항, 브랜치, 이슈, 풀 리퀘스트가 대화 옆에 있어요. 커밋,
  푸시, 병합도 거기서 하세요. 각각 실행할 때 한 번씩 물어봐요.
- **방해하지 않고 물어보세요.** 메시지를 `@help`로 시작하면 작업은 계속 진행되고, 그동안 Helper가 답해요.
  Helper는 프로젝트를 읽을 수 있지만 바꿀 수는 없어요.
- **한 번 더 검토받으세요.** Autopilot을 켜면 작업이 끝날 때마다 Helper가 검토하고, 고칠 것이 있으면
  돌려보내요.
- **계획부터 합의하세요.** 코드를 쓰기 전에 계획을 수락하거나, 의견을 주거나, 거절할 수 있어요.
- **작업물을 안전하게 지키세요.** Kleio는 변경 사항을 날려 버릴 `git reset --hard` 같은 파괴적인
  명령이 있는지 확인하고, 그런 명령은 거부해요.

이런 확인은 안전장치일 뿐, 샌드박스는 아니에요. Kleio는 내 사용자 권한으로 명령을 실행하고, GitHub를
포함해 그 Mac에 로그인된 계정을 쓸 수 있어요.

## 모션과 목표

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kleio-motion.webp" alt="극장 무대를 배경으로 한 모션의 첫 화면: Your idea, up on screen(내 아이디어를 화면 위로)">
      <h3>모션: 내 아이디어를 영상으로</h3>
      <p>어떤 영상인지 설명하면 완성된 MP4를 받아요. Kleio가 쉬운 질문을 몇 가지 하고, 모든 장면을 디자인하고, 애니메이션을 만들어요.</p>
      <p>제품 출시 영상, 내 스크린샷으로 만든 앱 안내 영상, 내 실제 웹사이트를 담은 영상, 전후 비교 영상을 만들어 보세요.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kleio-goals.webp" alt="해 뜰 무렵의 신전을 배경으로 한 목표의 첫 화면: Give me something big(큰 일을 맡겨 주세요)">
      <h3>목표: 한 번에 끝나지 않는 큰 작업</h3>
      <p>어디까지 가고 싶은지 말해 주세요. 계획에 동의하고 시작을 누르면 돼요. Kleio가 끝까지 챙기고, 일이 여러 갈래로 나뉘면 작업자 팀을 불러요.</p>
      <p>작업이 한 구간 끝날 때마다 어떻게 끝났는지, 무엇을 확인했는지 볼 수 있어요.</p>
    </td>
  </tr>
</table>

## 음성 에이전트: 내 작업에 전화를 걸어 보세요

<p align="center">
  <img src="docs/screenshots/kleio-voice.webp" alt="음성 통화: 월계관 안에 Kleio의 마크가 있고, 끝난 일과 아직 진행 중인 일, 내 손이 필요한 일을 Kleio가 말해 주는 모습" width="100%">
</p>

⌘⇧B를 누르고 말하세요. 끝난 일, 실패한 일, 내 손이 필요한 일을 Kleio가 알려 줘요. 말하는 동안
보고서를 화면에 띄워 주거나 웹을 검색해 주기도 해요. 프롬프트를 써서 읽어 준 다음, 좋다고 하면 보내 줄
수도 있어요.

음성 기능을 쓰려면 본인의 OpenAI API 키가 필요해요.

## 채팅: 바로 쓸 수 있는 답

<p align="center">
  <img src="docs/screenshots/kleio-chat.webp" alt="노트북 견적 세 개를 표로 비교한 채팅: 분명한 추천이 있고, 옆에는 Kleio가 기억하는 내용이 보이는 모습" width="100%">
</p>

문서나 사진 한 무더기를 넣고 물어보세요. Brain을 설정하면 Kleio가 나에 관한 중요한 것들을 기억해요.
무엇을 기억하는지는 채팅 바로 옆에서 전부 볼 수 있어요.

## 그 밖의 기능

|                           |                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| **앱 연결**               | Composio를 통해 본인 키로 Gmail, Notion 등을 연결해요                                        |
| **나만의 도구 추가**      | **Settings → Tools**(설정 → 도구)에서 MCP 서버를 연결해요                                    |
| **어디서나 받아쓰기**     | 어느 채팅창에서든 말로 입력하세요. Whisper가 내 Mac에서 글로 바꿔 줘요                       |
| **Kleio에서 파일 열기**   | PDF, Markdown, CSV 파일과 사진을 앱을 벗어나지 않고 봐요                                     |
| **이미지 만들기**         | OpenAI를 연결하면 세션에서 이미지를 부탁할 수 있어요                                         |
| **실제 코드 찾아보기**    | Steroids가 코딩 에이전트에게 오프라인에서도 쓸 수 있는 무료 오픈 소스 코드 라이브러리를 줘요 |
| **하던 곳에서 이어 하기** | 초안은 채팅마다 보관되고, 자리를 비운 사이 있었던 일은 섹션마다 알려 줘요                    |
| **인터넷 라디오**         | 어떤 빌드에는 배경 음악이 필요하니까요                                                       |

## AI는 내가 골라요

<p align="center">
  <img src="docs/screenshots/kleio-providers.webp" alt="Settings의 AI providers 화면: 프라이빗 모델이 별도 상자에 있고, 이어서 Anthropic, OpenAI, xAI, Moonshot이 연결돼 있으며, 더 추가할 수 있는 모습" width="100%">
</p>

**Settings → AI providers**(설정 → AI 제공업체)에서 원하는 만큼 연결하세요.

| 연결할 AI                                                       | 방법                                                                                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Claude (Anthropic)                                              | Anthropic API 키를 추가하세요. 토큰 단위로 과금되며, [Claude 요금제와는 별도로 청구됩니다](docs/claude-api-key.md) |
| ChatGPT (OpenAI)                                                | 로그인하세요. 기존 요금제를 써요                                                                                   |
| Grok (xAI)                                                      | SuperGrok이나 X Premium으로 로그인하거나 API 키를 추가하세요                                                       |
| Kimi (Moonshot)                                                 | Kimi For Coding 요금제로 로그인하거나 API 키를 추가하세요                                                          |
| Z.AI (GLM), MiniMax, DeepSeek, Sakana, OpenRouter, Hugging Face | API 키를 추가하세요                                                                                                |
| Xiaomi MiMo                                                     | Token Plan 또는 API Credits 키를 추가하세요                                                                        |
| Ollama                                                          | 내 Mac에서 돌아가요. 키가 필요 없어요                                                                              |
| LM Studio, llama.cpp, vLLM 또는 OpenAI 호환 서버                | 서버 주소를 추가하세요                                                                                             |
| Tinfoil                                                         | Kleio가 돌아가는 Mac에서 수동으로 설정하세요                                                                       |

### 개인정보가 걱정되나요?

채팅을 대형 AI 회사에 보내지 않는 방법이 두 가지 있어요.

- **모델을 직접 실행하세요.** [Ollama](https://ollama.com)를 설치하면 Kleio가 찾아내요. 다른 모델을
  쓰고 싶다면 Kleio 안에서 Hugging Face를 검색해 내려받으세요. 채팅은 내 컴퓨터에 머물러요.
- **Tinfoil을 쓰세요.** 프롬프트는 Tinfoil조차 읽을 수 없는 봉인된 하드웨어 안에서 처리돼요. 코드도
  공개돼 있어서 직접 확인할 수 있어요. Kleio에서는 이 모델들에 **Private**(프라이빗) 표시가 붙어요.
  [Tinfoil 더 알아보기](https://docs.tinfoil.sh/introduction).

솔직하게 말씀드릴 점이 두 가지 있어요. 클라우드 제공업체를 고르면 메시지는 그 회사로 전송돼요. 그리고 음성
에이전트는 OpenAI에서 실행되기 때문에, 음성 에이전트가 읽는 내용은 OpenAI로 전송돼요.

## iPhone용 Kleio: 곧 출시 예정

<p align="center">
  <img src="docs/screenshots/kleio-iphone.webp" alt="개발 중인 iPhone용 Kleio: 홈 화면, 일하고 있는 전문가, 그룹 채팅" width="100%">
</p>

**iPhone 앱이 곧 출시돼요.** 똑같은 Kleio가 주머니 속으로 들어와요. Mac이 깨어 있고 연결돼 있는 동안에는
어디서든 상황을 확인하고, 질문에 답하고, 새 일을 보낼 수 있어요. 제 휴대폰에서는 이미 돌아가고 있어요.

## 바탕이 된 엔진

Kleio는 Ken Kai의 [GG Framework](https://github.com/KenKaiii/gg-framework)에 있는 코딩 에이전트
**GG Coder**를 바탕으로 만들었어요. 그는 이 에이전트를 다른 코딩 에이전트 19개와
경주시켰고, 모두 같은 AI 모델을 썼어요. **이 에이전트가 가장 먼저 끝냈고, 사용량도 가장 적었어요.**

분명히 해 둘 점이 있어요.

- 이건 GG Coder의 결과이지 Kleio의 결과가 아니에요. Kleio 자체는 경주를 해 본 적이 없어요.
- Kleio의 엔진은 GG Coder의 이전 버전에서 왔어요. 여기에 이후에 나온 수정 가운데 골라 넣은 것과 제가
  직접 바꾼 것이 더해져 있어요.
- Ken Kai는 그 뒤로 새 경주를 했어요. 결과는 그의
  [현재 README](https://github.com/KenKaiii/gg-framework#readme)에 있어요.

<details>
<summary><strong>에이전트 20개 모두 보기</strong></summary>

| 에이전트           | 전체 테스트에 걸린 시간 | 전체 테스트당 사용량 | 이 에이전트와 비교한 GG Coder |
| ------------------ | ----------------------- | -------------------- | ----------------------------- |
| **GG Coder**       | **99 s**                | **$0.015**           |                               |
| Codewhale          | 110 s                   | $0.022               | 10% 더 빠름, 32% 덜 사용      |
| Kimi Code          | 120 s                   | $0.029               | 18% 더 빠름, 47% 덜 사용      |
| GitHub Copilot CLI | 125 s                   | $0.027               | 21% 더 빠름, 44% 덜 사용      |
| Goose              | 126 s                   | $0.021               | 22% 더 빠름, 27% 덜 사용      |
| ForgeCode          | 138 s                   | $0.042               | 28% 더 빠름, 63% 덜 사용      |
| Claude Code        | 141 s                   | $0.039               | 30% 더 빠름, 60% 덜 사용      |
| Factory Droid      | 144 s                   | $0.026               | 32% 더 빠름, 40% 덜 사용      |
| Crush              | 153 s                   | $0.038               | 36% 더 빠름, 59% 덜 사용      |
| Dirac              | 154 s                   | $0.030               | 36% 더 빠름, 48% 덜 사용      |
| Mistral Vibe       | 155 s                   | $0.037               | 36% 더 빠름, 58% 덜 사용      |
| DeepSeek-Reasonix  | 157 s                   | $0.026               | 37% 더 빠름, 40% 덜 사용      |
| Oh My Pi           | 167 s                   | $0.031               | 41% 더 빠름, 50% 덜 사용      |
| Xum                | 172 s                   | $0.047               | 43% 더 빠름, 68% 덜 사용      |
| Prime Agent        | 176 s                   | $0.031               | 44% 더 빠름, 51% 덜 사용      |
| Docker Agent       | 176 s                   | $0.023               | 44% 더 빠름, 33% 덜 사용      |
| Deep Agents        | 189 s                   | $0.041               | 48% 더 빠름, 62% 덜 사용      |
| Hermes Agent       | 191 s                   | $0.040               | 48% 더 빠름, 61% 덜 사용      |
| Qwen Code          | 212 s                   | $0.063               | 54% 더 빠름, 76% 덜 사용      |
| jcode              | 236 s                   | $0.058               | 58% 더 빠름, 74% 덜 사용      |

<sub>모든 에이전트가 Claude Haiku 5.5를 썼고, 테스트는 모두 3,000회 넘게 실행했어요. 이 표는 2026년 10월 25일에 한 번 치른 경주의 결과예요. 과제 7개를 5번씩 실행했고, 모든 에이전트는 당시 최신 버전이었어요.</sub>

이 표와 그 아래 설명은 Ken Kai의 것으로,
[그의 README](https://github.com/KenKaiii/gg-framework/blob/c1aa287bdeea5243dfc8091dd6efa6d649449146/README.md)에서
내용을 바꾸지 않고 가져왔어요.

</details>

## 설치하기

macOS 14 이상을 쓰는 Apple silicon Mac(M1 이상)이 필요해요. Intel, Windows, Linux용 버전은 없어요.

1. **[Kleio를 다운로드하세요](https://github.com/fmckie/kleio/releases/latest).** **Assets** 아래에서
   `.dmg`로 끝나는 파일을 골라 열고, Kleio를 응용 프로그램(Applications) 폴더로 끌어다 놓으세요.
2. **Kleio를 열고 Get started on this Mac(이 Mac에서 시작하기)을 선택하세요.** 백그라운드 서비스를
   설정한 뒤 앱이 다시 열려요. 두 번째 Mac은 필요 없어요.
3. **AI를 고르고 로그인하세요.** 지원되는 계정으로 로그인하면 API 키가 필요 없어요. 다만 제공업체에 따라
   유료 요금제가 필요할 수 있어요.
4. **무엇이든 부탁해 보세요.** 질문을 입력하거나 추천 문구를 고친 다음 보내세요.

Mac용 Kleio는 자동으로 업데이트돼요.

> [!IMPORTANT]
> 이미 Kleio 호스트를 쓰고 있나요? 호스트와 데이터를 그대로 두세요. 설정을 다시 시도하려고 호스트를
> 초기화하거나 잠금을 지우지 마세요. 설정 중에 복구가 필요하다고 나오면 거기서 멈추고, 원래 쓰던 Mac과
> 파일을 그대로 보관하세요.

<details>
<summary><strong>노트북을 덮어도 작업 이어 가기</strong></summary>

Kleio가 돌아가는 Mac을 **호스트**라고 불러요. 노트북이 호스트여도 돼요. 덮개를 닫아도 작업이 계속되길
바란다면, 늘 깨어 있는 다른 Mac에서 Kleio를 실행하고 노트북을 그 Mac에 연결하세요.

1. 늘 깨어 있는 Mac에 위의 순서대로 Kleio를 설치하세요. 그 Mac에서 이미 호스트가 돌아가고 있다면
   호스트부터 업데이트하세요. 노트북만 업데이트해서는 이전 버전의 호스트를 제한할 수 없어요.
2. 그 Mac에서 **Settings → Devices → Pair a device**(설정 → 기기 → 기기 페어링)를 여세요. 채팅과 원격
   코딩을 하려면 **Grant admin access to my own device for chat and remote coding**(채팅과 원격 코딩을
   위해 내 기기에 관리자 권한 주기)을 선택하세요.
3. **Show pairing code**(페어링 코드 보기)를 선택한 다음 **Copy pairing text**(페어링 텍스트 복사)를
   선택하세요. 이 텍스트는 다른 사람에게 알려 주지 마세요.
4. 노트북에서 **Connect to another Mac**(다른 Mac에 연결)을 선택하고, 텍스트를 붙여 넣은 뒤 호스트가
   맞는지 확인하세요.
5. 다른 Mac에서 노트북을 승인하세요. 기기 코드가 서로 일치할 때만 승인해야 해요.

**본인의 기기만 페어링하세요.** 관리자 기기는 채팅과 파일을 공유하고, 기기를 관리할 수 있고, 호스트의
GitHub 계정으로 게시할 수 있어요. 일반 기기는 연결 상태를 보고 연결을 끊는 것만 할 수 있고, 자동으로
관리자가 되는 일은 없어요. 페어링된 기기를 살펴보고, 더는 내가 관리하지 않는 기기는 권한을 취소하세요.

호스트는 Kleio를 실행하고 대화를 저장해요. 호스트가 잠들거나 연결이 끊기면, 호스트를 깨우고 연결을
복구하세요. 다시 페어링하기 전에 먼저 노트북이 다시 연결되기를 기다리세요.

[호스트 설정과 페어링 안내](packages/kleio-host/README.md)

</details>

## 링크

- [새로운 소식](https://github.com/fmckie/kleio/releases)
- [버그 신고하기](https://github.com/fmckie/kleio/issues)
- [보안 문제를 비공개로 신고하기](SECURITY.md)
- [Kleio에 기여하기](CONTRIBUTING.md)와 [행동 강령](CODE_OF_CONDUCT.md)
- [호스트 설정과 페어링 안내](packages/kleio-host/README.md)
- [Kleio Coder, 터미널에서 쓰는 같은 엔진](packages/ggcoder/README.md)
- [Mac용 Kleio를 서명하고 배포하는 방법](gg-app/DISTRIBUTION.md)

<details>
<summary>소스에서 빌드하기</summary>

Node.js 22, pnpm 10, 그리고 [Tauri 사전 준비 항목](https://v2.tauri.app/start/prerequisites/)이 필요해요.

```bash
git clone https://github.com/fmckie/kleio.git
cd kleio
pnpm install
node gg-app/scripts/kleio/cli.mjs dev  # 신뢰하는 ~/kleio 체크아웃, macOS 14 이상
```

평소 작업에는 [격리된 Mac 작업 방식](docs/kleio-development.md)을 쓰세요. `kleio status`로 활성 세션과
저장 공간을 확인하고, `kleio dev`로 편집하고, `kleio clean`으로 저장 공간을 점검하세요. `kleio install`은
로컬 빌드를 설치된 앱으로 직접 올리려고 할 때만 쓰세요. `kleio install --check`를 쓰면 설치된 앱을 바꾸지
않고 필요한 조건을 확인할 수 있어요.
한 번 쓰고 버릴 환경에서 첫 실행을 테스트하려면
[로컬 호스트로 개발하기](packages/kleio-host/README.md#develop-against-a-local-host)를 참고하세요.

```bash
pnpm build      # build all packages (gg-ai → gg-agent + gg-core → ggcoder)
pnpm check      # 타입 검사
pnpm test       # vitest
pnpm lint
```

iPhone용 Kleio도 여기서 빌드해요. Xcode, 본인의 Apple 개발자 팀, iOS 18 이상이 필요해요.
`DEVICE=<udid> pnpm --filter gg-app ios:device`를 실행하세요.

</details>

## 출처와 감사의 말

Kleio는 Ken Kai의 [GG Framework](https://github.com/KenKaiii/gg-framework)를 바탕으로 만들었어요. 제가
처음부터 설계한 것이 아니에요. 그의 엔진과 앱을 가져와 Kleio로 새롭게 다듬었고, 그다음 호스트, 기기 사이의
연결, 전문가, 음성, iPhone 앱을 더했어요.

Kleio가 거기서 가져온 것은 모두 MIT 라이선스로 공개된 것이에요. Kleio도 MIT 라이선스를 따르고,
[LICENSE](LICENSE)에는 Ken Kai의 원래 저작권 표시가 Kleio의 저작권 표시와 함께 남아 있어요.

**creativeprofit22** 님께도 감사드려요. 인터넷 라디오 기능 가운데 WSL 안에서 Windows로 소리를 재생하는 부분을
만들어 주셨어요.

<sub>스크린샷은 Kleio 2.4.0의 화면이고, 그 안의 프로젝트와 사람, 대화는 지어낸 것이에요.</sub>
