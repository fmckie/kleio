<p align="center">
  <img src="gg-app/src-tauri/icons/kleio/128x128@2x.png" alt="" width="112">
</p>

<h1 align="center">Kleio</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <strong>日本語</strong> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a>
</p>

<p align="center"><sub>このページは翻訳です。原文は英語版のREADMEです。訳の修正も歓迎します。</sub></p>

<p align="center">
  <strong>あらゆるAIを、ひとつのアプリで。ハンドルを握るのは、あなた。</strong>
</p>

<p align="center">
  チャットする。コードを書く。動画を作る。大きな仕事を任せる。スペシャリストのチームを動かす。<br>
  そのすべてを、声に出して相談できます。あなたのMacで、あなたが選んだAIと。
</p>

<p align="center">
  <a href="https://github.com/fmckie/kleio/releases/latest"><img src="https://img.shields.io/github/v/release/fmckie/kleio?display_name=release&style=for-the-badge&label=Download%20for%20Mac&labelColor=1a0a0d&color=b31d30" alt="Mac版Kleioの最新版をダウンロード"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Open%20source-MIT-b31d30?style=for-the-badge&labelColor=1a0a0d" alt="MITライセンスのオープンソース"></a>
</p>

<p align="center">
  <img src="docs/screenshots/kleio-home.png" alt="KleioのHome画面。深紅の煙を背景に、円柱をかたどったKのマークとKleioの名前、そしてChat、Code、Motion、Goals、Specialists、Voice agentのボタンが並んでいる" width="100%">
</p>

<p align="center">
  <a href="#どのデバイスでも同じkleio">デバイス</a> ·
  <a href="#スペシャリストあなたが休んでいる間も働くチーム">スペシャリスト（Specialists）</a> ·
  <a href="#コード作業は任せて過程はすべて見える">コード（Code）</a> ·
  <a href="#モーションとゴール">モーション（Motion）とゴール（Goals）</a> ·
  <a href="#音声エージェント電話をかけるように仕事と話す">音声エージェント（Voice agent）</a> ·
  <a href="#チャットちゃんと使える答えを">チャット（Chat）</a> ·
  <a href="#aiは自分で選べる">AIを選ぶ</a> ·
  <a href="#インストール">インストール</a>
</p>

<p align="center">
  📱 <strong>iPhone版Kleioを近日リリースします。</strong> <a href="#iphone版kleio近日リリース">見てみる</a>
</p>

今は、チャット、コーディング、動画づくりのそれぞれに別のAIアプリが必要で、そのたびにゼロから始めることになります。**Kleioは、そのすべてを1つのMacアプリでこなすAIハーネスです。** 自分のAIをつないで、してほしいことをKleioに伝えてください。調べもの、アプリ開発、動画づくりのほか、Grok BotのようにAIヘルパーのチームを動かすこともできます。Kleioはあなたのことを覚えていて、AIはいつでも切り替えられます。無料のオープンソースです。

## Kleioを選ぶ理由

Claudeのアプリを使えば、相手はClaude。Codexを使えば、相手はOpenAI。他社が決めた作りの中で使うことになり、利用枠もすぐになくなります。**Kleioは、あなたを運転席に戻します。**

- **使いたいAIをつなげます。** 対応しているアカウントでサインインする、APIキーを追加する、自分のMacでモデルを動かす。どの方法でもかまいません。
- **仕事ごとに、合ったAIを選べます。** チャット、コーディングのセッション、スペシャリストのそれぞれで、別のAIを使えます。切り替えはいつでも自由です。
- **完成した仕事を受け取れます。** Kleioは、コードを編集してテストを実行し、動画を書き出し、レポートを提出します。あなたの対応が必要なことも知らせます。
- **自分のMacに置いておけます。** チャットや記憶は、あなたのMacに保存されます。どのAIにメッセージを見せるかは、あなたが選びます。
- **自分のものにできます。** KleioはMITライセンスです。読むのも、変えるのも、自分好みに仕立てるのも自由です。

## どのデバイスでも、同じKleio

Kleioは**セルフホスト型**です。つまり、あなたが持っているMacの上で動きます。Kleioのクラウドも、Kleioのアカウントもありません。作業をするのも、チャットやファイル、記憶を保管するのも、そのMacです。ほかのデバイスはそのMacにつながるので、どこにいても同じKleioを使えます。

| デバイス                                                 | 役割                                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Mac mini**、または電源を入れたままにできるMac          | Kleioの拠点です。いつも起きているので、スペシャリストは時間どおりに動き、長い作業も寝ている間に終わります |
| **ノートパソコン**（必要な場合）                         | 外出先で使う、フル機能のアプリです。作業を始めてふたを閉じても、家のMacが続けてくれます                   |
| **iPhone**（[近日リリース](#iphone版kleio近日リリース)） | ポケットの中のKleioです。終わった作業を確認したり、質問に答えたり、新しい作業を始めたりできます           |

こうした仕組みにしているのには、理由があります。

- **あなたが手を止めても、作業は止まりません。** ノートパソコンは、閉じるとスリープします。Mac miniなら、昼も夜も動かしたままにできます。
- **同期するものがありません。** ノートパソコンで始めたチャットの続きを、iPhoneでできます。チャットは同じもので、ファイルも、スペシャリストも、記憶も同じです。
- **ずっとあなたのものです。** すべてはあなた自身のMacに保管され、ほかのデバイスとの接続はエンドツーエンドで暗号化されます。

**Macが1台しかなくても大丈夫です。** 必要なのはそれだけです。Kleioはその1台だけで動き、Macが起きている間はいつでも働きます。ふたを閉じても作業を続けたい場合は、[2台目のMacをつなぐ](#インストール)こともできます。

## スペシャリスト：あなたが休んでいる間も働くチーム

<p align="center">
  <img src="docs/screenshots/kleio-specialists.webp" alt="スペシャリストの神殿。台座の上に7体の小さなキャラクターが並び、Courierは作業中、Ledgerは助けを求めていて、Gardenerは眠っている" width="100%">
</p>

スペシャリストには、ふだんの言葉で名前と仕事を与えます。たとえば「平日の毎朝7時30分に、いちばん重要なニュースを3つ送って」。スケジュールはKleioが組み立てます。大事なときだけ知らせてもらうこともできます。

ちょっとニヤリとするのは、ここです。**スペシャリストは、それぞれ自分専用のAIを持てます。** リサーチ担当はプライベートなモデルで、ライター担当はClaudeで動かせます。

### グループチャットに集める

<p align="center">
  <img src="docs/screenshots/kleio-group-chat.webp" alt="チームの食事会を計画するグループチャット。Ledgerが候補を予算と照らし合わせ、招待状を書いているQuillに引き継いでいる" width="100%">
</p>

一度頼めば、スペシャリスト同士で仕事を受け渡します。この例では、Scoutがレストランを見つけ、Ledgerが予算に合うかを確認し、Quillが招待状を書いています。1つのルームには、最大8人のスペシャリストが入れます。

## コード：作業は任せて、過程はすべて見える

<p align="center">
  <img src="docs/screenshots/kleio-code.webp" alt="コーディングのセッション。Kleioが二重請求をどう直したかを説明し、行った7つの手順を並べ、変更した行を会話の横に表示している" width="100%">
</p>

Kleioにプロジェクトを指定して、やりたいことを伝えてください。Kleioがコードを読み、変更を加え、チェックを実行します。

- **何が変わったのか、正確にわかります。** 変更内容、ブランチ、Issue、プルリクエストが会話の横に並びます。コミット、プッシュ、マージもそこからできます。どれも、実行の前に一度確認します。
- **作業を止めずに質問できます。** メッセージを`@help`で始めると、ビルドを続けたままHelperが答えます。Helperはプロジェクトを読めますが、変更はできません。
- **別の目でもチェックできます。** Autopilotをオンにすると、実行が終わるたびにHelperがレビューし、直すところがあれば差し戻します。
- **先に計画をすり合わせます。** コードが書かれる前に、計画を承認する、意見を返す、却下する、のどれかを選べます。
- **あなたの作業を守ります。** Kleioは、変更が失われてしまう`git reset --hard`のような破壊的なコマンドがないかを確認し、あれば実行を拒否します。

こうしたチェックは安全対策であって、サンドボックス（隔離された環境）ではありません。Kleioはあなたの権限でコマンドを実行します。また、GitHubを含め、そのMacでサインインしているアカウントを使えます。

## モーションとゴール

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kleio-motion.webp" alt="Motionの最初の画面。劇場の舞台に「Your idea, up on screen」（あなたのアイデアをスクリーンに）と書かれている">
      <h3>モーション：あなたのアイデアを動画に</h3>
      <p>作りたいものを説明すると、完成したMP4が手に入ります。Kleioがわかりやすい質問をいくつかして、すべてのシーンをデザインし、アニメーションを作ります。</p>
      <p>製品の発表動画、スクリーンショットを使ったアプリの紹介、自分の実際のウェブサイトの動画、ビフォーアフターの動画を作れます。</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kleio-goals.webp" alt="Goalsの最初の画面。日の出を迎えた神殿に「Give me something big」（大きな仕事をください）と書かれている">
      <h3>ゴール：一度では終わらない大きな仕事に</h3>
      <p>最終的にどうなっていたいかを伝えてください。計画に納得したら、開始を押します。あとはKleioが最後まで進めます。仕事を分けられるときは、ワーカーのチームを呼びます。</p>
      <p>作業がひと区切りつくと、どう終わったのか、何を確認したのかがわかります。</p>
    </td>
  </tr>
</table>

## 音声エージェント：電話をかけるように、仕事と話す

<p align="center">
  <img src="docs/screenshots/kleio-voice.webp" alt="音声通話の画面。月桂冠の中にKleioのマークがあり、終わったこと、まだ実行中のこと、あなたの対応が必要なことをKleioが話している" width="100%">
</p>

⌘⇧Bを押して、話しかけてください。終わったこと、失敗したこと、あなたの対応が必要なことを、Kleioが教えてくれます。話している間に、レポートを画面に出したり、ウェブを検索したりもできます。プロンプトを書いて読み上げ、あなたが「はい」と言ったら送信することもできます。

音声を使うには、自分のOpenAI APIキーが必要です。

## チャット：ちゃんと使える答えを

<p align="center">
  <img src="docs/screenshots/kleio-chat.webp" alt="ノートパソコンの見積もり3件を表で比べるチャット。はっきりしたおすすめが示され、横にはKleioが覚えていることが表示されている" width="100%">
</p>

書類やたくさんの写真を放り込んで、質問してください。Brainを設定すると、Kleioがあなたについて大事なことを覚えます。何を覚えているかは、チャットのすぐ横ですべて見られます。

## ほかにも、こんなことができます

|                            |                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| **アプリをつなぐ**         | GmailやNotionなどに、自分のキーを使ってComposio経由でつながります                                |
| **自分のツールを追加する** | **Settings → Tools**（設定 → ツール）からMCPサーバーをつなげます                                 |
| **どこでも音声入力**       | どのチャット欄にも、声で入力できます。Whisperが、あなたのMac上で文字にします                     |
| **Kleioでファイルを開く**  | PDF、Markdown、CSVファイル、画像を、アプリを離れずに開けます                                     |
| **画像を作る**             | OpenAIを接続すると、セッションの中で頼めます                                                     |
| **本物のコードを調べる**   | Steroidsが、オフラインで使える無料のオープンソースコード集をコーディングエージェントに提供します |
| **続きから始める**         | 下書きはチャットごとに残ります。離れていた間の出来事は、各セクションが教えてくれます             |
| **インターネットラジオ**   | BGMがほしくなるビルドもありますから                                                              |

## AIは自分で選べる

<p align="center">
  <img src="docs/screenshots/kleio-providers.webp" alt="SettingsのAI providers画面。プライベートなモデルが専用の枠にまとまり、続いて接続済みのAnthropic、OpenAI、xAI、Moonshotと、追加できるプロバイダーが並んでいる" width="100%">
</p>

**Settings → AI providers**（設定 → AIプロバイダー）で、好きなだけ接続できます。

| 接続先                                                           | 方法                                                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Claude（Anthropic）                                              | AnthropicのAPIキーを追加。トークン単位の課金で、[Claudeのプランとは別に請求されます](docs/claude-api-key.md) |
| ChatGPT（OpenAI）                                                | サインイン。今のプランを使います                                                                             |
| Grok（xAI）                                                      | SuperGrokかX Premiumでサインイン、またはAPIキーを追加                                                        |
| Kimi（Moonshot）                                                 | Kimi For Codingプランでサインイン、またはAPIキーを追加                                                       |
| Z.AI（GLM）、MiniMax、DeepSeek、Sakana、OpenRouter、Hugging Face | APIキーを追加                                                                                                |
| Xiaomi MiMo                                                      | Token PlanかAPI Creditsのキーを追加                                                                          |
| Ollama                                                           | 自分のMacで動きます。キーは不要です                                                                          |
| LM Studio、llama.cpp、vLLM、そのほかのOpenAI互換サーバー         | サーバーのアドレスを追加                                                                                     |
| Tinfoil                                                          | Kleioを動かすMacで、手動で設定                                                                               |

### プライバシーが気になる方へ

チャットの内容を大手AI企業に渡さない方法は、2つあります。

- **自分でモデルを動かす。** [Ollama](https://ollama.com)をインストールすると、Kleioが見つけます。別のモデルを使いたいときは、Kleioの中でHugging Faceを検索してダウンロードできます。チャットは、あなたのマシンの中にとどまります。
- **Tinfoilを使う。** プロンプトは、Tinfoil自身でさえ読めない、封印されたハードウェアの中で処理されます。コードは公開されているので、自分で確かめられます。Kleioは、そのモデルに**Private**（プライベート）と表示します。[Tinfoilについて詳しくはこちら](https://docs.tinfoil.sh/introduction)。

正直にお伝えしておきたいことが2つあります。クラウドのプロバイダーを選ぶと、メッセージはその会社に送られます。また、音声エージェントはOpenAIで動くので、エージェントが読んだ内容はOpenAIに送られます。

## iPhone版Kleio：近日リリース

<p align="center">
  <img src="docs/screenshots/kleio-iphone.webp" alt="開発中のiPhone版Kleio。Home画面、作業中のスペシャリスト、グループチャット" width="100%">
</p>

**iPhoneアプリを近日リリースします。** ポケットに入る、同じKleioです。Macが起きていて接続されていれば、どこからでも様子を見たり、質問に答えたり、新しい作業を送ったりできます。私のiPhoneでは、もう動いています。

## 土台になっているエンジン

Kleioの土台は、[GG Framework](https://github.com/KenKaiii/gg-framework)のコーディングエージェント、**GG Coder**です。作者のKen Kaiさんは、これをほかの19のコーディングエージェントとレースで競わせました。使ったAIモデルは、すべて同じです。**結果は1位で、使用量も最少でした。**

正直に書いておきます。

- これはGG Coderの結果で、Kleioの結果ではありません。Kleio自体は、レースに出ていません。
- Kleioのエンジンは、以前のGG Coderのリリースをもとに、その後の修正から選んだものと、私自身の変更を加えたものです。
- Ken Kaiさんは、その後さらに新しいレースを行っています。結果は[現在のREADME](https://github.com/KenKaiii/gg-framework#readme)にあります。

<details>
<summary><strong>20のエージェントをすべて見る</strong></summary>

| エージェント       | テスト一式の所要時間 | テスト一式あたりの使用量 | 相手と比べたGG Coder       |
| ------------------ | -------------------- | ------------------------ | -------------------------- |
| **GG Coder**       | **99 s**             | **$0.015**               |                            |
| Codewhale          | 110 s                | $0.022                   | 10%速く、使用量は32%少ない |
| Kimi Code          | 120 s                | $0.029                   | 18%速く、使用量は47%少ない |
| GitHub Copilot CLI | 125 s                | $0.027                   | 21%速く、使用量は44%少ない |
| Goose              | 126 s                | $0.021                   | 22%速く、使用量は27%少ない |
| ForgeCode          | 138 s                | $0.042                   | 28%速く、使用量は63%少ない |
| Claude Code        | 141 s                | $0.039                   | 30%速く、使用量は60%少ない |
| Factory Droid      | 144 s                | $0.026                   | 32%速く、使用量は40%少ない |
| Crush              | 153 s                | $0.038                   | 36%速く、使用量は59%少ない |
| Dirac              | 154 s                | $0.030                   | 36%速く、使用量は48%少ない |
| Mistral Vibe       | 155 s                | $0.037                   | 36%速く、使用量は58%少ない |
| DeepSeek-Reasonix  | 157 s                | $0.026                   | 37%速く、使用量は40%少ない |
| Oh My Pi           | 167 s                | $0.031                   | 41%速く、使用量は50%少ない |
| Xum                | 172 s                | $0.047                   | 43%速く、使用量は68%少ない |
| Prime Agent        | 176 s                | $0.031                   | 44%速く、使用量は51%少ない |
| Docker Agent       | 176 s                | $0.023                   | 44%速く、使用量は33%少ない |
| Deep Agents        | 189 s                | $0.041                   | 48%速く、使用量は62%少ない |
| Hermes Agent       | 191 s                | $0.040                   | 48%速く、使用量は61%少ない |
| Qwen Code          | 212 s                | $0.063                   | 54%速く、使用量は76%少ない |
| jcode              | 236 s                | $0.058                   | 58%速く、使用量は74%少ない |

<sub>すべてのエージェントでClaude Haiku 5.5を使い、テストの実行は合わせて3,000回を超えます。表は、2026年10月25日に行った1回のレースの結果です。タスクは7つ、実行は各5回で、どのエージェントもその時点の現行版です。</sub>

表とその下の注記はKen Kaiさんによるもので、[本人のREADME](https://github.com/KenKaiii/gg-framework/blob/c1aa287bdeea5243dfc8091dd6efa6d649449146/README.md)から内容を変えずに載せています。

</details>

## インストール

Appleシリコン搭載のMac（M1以降）と、macOS 14以降が必要です。Intel版、Windows版、Linux版はありません。

1. **[Kleioをダウンロード](https://github.com/fmckie/kleio/releases/latest)します。** **Assets**（配布ファイル）の下にある、末尾が`.dmg`のファイルを選びます。開いたら、Kleioを「アプリケーション」（Applications）フォルダにドラッグします。
2. **Kleioを開き、Get started on this Mac（このMacで始める）を選びます。** バックグラウンドサービスが設定され、Kleioがもう一度開きます。2台目のMacは必要ありません。
3. **使うAIを選んで、サインインします。** 対応しているアカウントでサインインすれば、APIキーは必要ありません。ただし、プロバイダーによっては有料プランが必要な場合があります。
4. **何か頼んでみましょう。** 質問を入力するか、表示された提案を編集して、送信します。

Mac版Kleioは、自動でアップデートされます。

> [!IMPORTANT]
> すでにKleioのホストを動かしている場合は、ホストとそのデータをそのまま残してください。セットアップをやり直すために、ホストをリセットしたり、ロックを削除したりしないでください。セットアップ中に復旧（recovery）を求められたら、そこで止めて、元のMacとファイルを残しておいてください。

<details>
<summary><strong>ノートパソコンを閉じても作業を続けるには</strong></summary>

Kleioが動いているMacを、**ホスト**と呼びます。ノートパソコンをホストにすることもできます。ふたを閉じても作業を続けたい場合は、スリープしない別のMacでKleioを動かし、ノートパソコンからそのMacに接続します。

1. スリープしないほうのMacに、上の手順でKleioをインストールします。すでにホストを動かしている場合は、先にそちらを更新してください。ノートパソコンだけを更新しても、古いホストに制限をかけることはできません。
2. そのMacで、**Settings → Devices → Pair a device**（設定 → デバイス → デバイスをペアリング）を開きます。チャットとリモートでのコーディングに使う場合は、**Grant admin access to my own device for chat and remote coding**（チャットとリモートコーディングのために、自分のデバイスに管理者権限を与える）を選びます。
3. **Show pairing code**（ペアリングコードを表示）を選び、続けて**Copy pairing text**（ペアリング用テキストをコピー）を選びます。このテキストは、ほかの人に見せないでください。
4. ノートパソコンで**Connect to another Mac**（別のMacに接続）を選び、テキストを貼り付けて、ホストを確認します。
5. デバイスコードが一致する場合にだけ、もう一方のMacでノートパソコンを承認します。

**ペアリングするのは、自分のデバイスだけにしてください。** 管理者デバイスは、チャットとファイルを共有します。デバイスを管理することも、ホストのGitHubアカウントを使って公開することもできます。標準デバイスにできるのは、接続状態の確認と切断だけです。自動で管理者に昇格することはありません。ペアリング済みのデバイスを見直し、もう自分の管理下にないものは取り消してください。

Kleioを動かし、会話を保存しているのはホストです。ホストがスリープしたり、接続が切れたりしたら、スリープを解除して接続を元に戻してください。もう一度ペアリングを試す前に、まずノートパソコンが再接続するのを待ってください。

[ホストのセットアップとペアリングのガイド](packages/kleio-host/README.md)

</details>

## リンク

- [更新情報](https://github.com/fmckie/kleio/releases)
- [不具合を報告する](https://github.com/fmckie/kleio/issues)
- [セキュリティの問題を非公開で報告する](SECURITY.md)
- [Kleioに貢献する](CONTRIBUTING.md)、[行動規範](CODE_OF_CONDUCT.md)
- [ホストのセットアップとペアリングのガイド](packages/kleio-host/README.md)
- [Kleio Coder：同じエンジンをターミナルで](packages/ggcoder/README.md)
- [Mac版Kleioの署名とリリースのしくみ](gg-app/DISTRIBUTION.md)

<details>
<summary>ソースからビルドする</summary>

Node.js 22、pnpm 10、[Tauriの前提条件](https://v2.tauri.app/start/prerequisites/)にあるものが必要です。

```bash
git clone https://github.com/fmckie/kleio.git
cd kleio
pnpm install
node gg-app/scripts/kleio/cli.mjs dev  # 信頼済みの~/kleioチェックアウト、macOS 14以降
```

日々の開発では、[Mac向けの分離された作業手順](docs/kleio-development.md)を使ってください。実行中のセッションとストレージの確認は`kleio status`、編集は`kleio dev`、ストレージの見直しは`kleio clean`です。`kleio install`は、手元の開発版を普段使うアプリに反映すると、はっきり決めたときだけ使います。`kleio install --check`を使うと、インストール済みのアプリを変えずに前提条件を確認できます。使い捨ての環境で初回起動をテストする場合は、[ローカルのホストを使って開発する](packages/kleio-host/README.md#develop-against-a-local-host)をご覧ください。

```bash
pnpm build      # build all packages (gg-ai → gg-agent + gg-core → ggcoder)
pnpm check      # 型チェック
pnpm test       # vitest
pnpm lint
```

iPhone版Kleioも、ここからビルドできます。Xcode、自分のApple Developerチーム、iOS 18以降が必要です。コマンドは`DEVICE=<udid> pnpm --filter gg-app ios:device`です。

</details>

## クレジット

Kleioは、Ken Kaiさんの[GG Framework](https://github.com/KenKaiii/gg-framework)をもとに作られています。私がゼロから設計したものではありません。GG Frameworkのエンジンとアプリを受け継いでKleioに作り変え、そこにホスト、デバイス同士をつなぐ仕組み、スペシャリスト、音声、iPhoneアプリを加えました。

KleioがGG Frameworkから取り入れたものは、すべてMITライセンスで公開されていたものです。KleioもMITライセンスです。[LICENSE](LICENSE)には、Kleioの著作権表示と並べて、Ken Kaiさんの元の著作権表示を残しています。

**creativeprofit22**さんにも感謝します。インターネットラジオのうち、WSLの中からWindowsで音を鳴らす部分を書いてくれました。

<sub>スクリーンショットはKleio 2.4.0の画面です。プロジェクト、人物、会話は架空のものです。</sub>
