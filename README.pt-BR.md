<p align="center">
  <img src="gg-app/src-tauri/icons/kleio/128x128@2x.png" alt="" width="112">
</p>

<h1 align="center">Kleio</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <strong>Português</strong> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a>
</p>

<p align="center"><sub>Esta é uma tradução. O README em inglês é o original, e correções são bem-vindas.</sub></p>

<p align="center">
  <strong>Todas as IAs. Um só app. Você no volante.</strong>
</p>

<p align="center">
  Converse, programe, crie vídeos, delegue trabalhos grandes, comande um time de especialistas<br>
  e fale sobre tudo isso em voz alta. No seu Mac, com a IA que você escolher.
</p>

<p align="center">
  <a href="https://github.com/fmckie/kleio/releases/latest"><img src="https://img.shields.io/github/v/release/fmckie/kleio?display_name=release&style=for-the-badge&label=Download%20for%20Mac&labelColor=1a0a0d&color=b31d30" alt="Baixe a versão mais recente do Kleio para Mac"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Open%20source-MIT-b31d30?style=for-the-badge&labelColor=1a0a0d" alt="Código aberto sob a licença MIT"></a>
</p>

<p align="center">
  <img src="docs/screenshots/kleio-home.png" alt="Tela inicial do Kleio: o K em forma de coluna e o nome sobre uma fumaça carmesim, com os botões Chat, Code, Motion, Goals, Specialists e Voice agent" width="100%">
</p>

<p align="center">
  <a href="#um-só-kleio-em-todos-os-seus-dispositivos">Seus dispositivos</a> ·
  <a href="#especialistas-specialists-um-time-que-trabalha-enquanto-você-descansa">Especialistas</a> ·
  <a href="#código-code-passe-o-trabalho-e-acompanhe-cada-passo">Código</a> ·
  <a href="#animação-motion-e-metas-goals">Animação e Metas</a> ·
  <a href="#agente-de-voz-voice-agent-converse-com-o-seu-trabalho">Voz</a> ·
  <a href="#conversa-chat-uma-resposta-que-dá-para-usar">Conversa</a> ·
  <a href="#você-escolhe-a-ia">Você escolhe a IA</a> ·
  <a href="#instalação">Instalação</a>
</p>

<p align="center">
  📱 <strong>O Kleio para iPhone chega em breve.</strong> <a href="#kleio-para-iphone-em-breve">Dê uma olhada</a>
</p>

Hoje você precisa de um app de IA para conversar, outro para programar e outro para fazer vídeos, e
começa do zero em cada um. **O Kleio é um harness de IA que faz tudo isso em um único app para
Mac.** Traga sua própria IA, conecte e diga ao Kleio do que você precisa. Ele pode pesquisar uma
pergunta, criar um app, fazer um vídeo ou comandar uma equipe de ajudantes de IA, como o Grok Bot.
Ele se lembra de você, e você pode trocar de IA quando quiser. Gratuito e de código aberto.

## Por que usar o Kleio

Use o app do Claude, e você tem o Claude. Use o Codex, e você tem a OpenAI. Você vive dentro do que
eles desenharam, e o seu limite de uso acaba rápido. **Com o Kleio, você volta ao volante.**

- **Conecte a IA que você quiser.** Entre com uma conta compatível, adicione uma chave de API ou rode
  um modelo no seu próprio Mac.
- **Escolha a IA certa para cada trabalho.** Cada conversa, sessão de código e especialista pode usar
  uma IA diferente. Troque quando quiser.
- **Receba o trabalho pronto.** O Kleio edita o código e roda os testes, renderiza o vídeo, entrega o
  relatório e avisa o que precisa de você.
- **Fica no seu Mac.** Suas conversas e memórias são guardadas nele. Você escolhe qual IA vê suas
  mensagens.
- **É seu.** O Kleio tem licença MIT. Leia, modifique, deixe com a sua cara.

## Um só Kleio, em todos os seus dispositivos

O Kleio é **auto-hospedado** (self-hosted): ele roda em um Mac que é seu. Não existe nuvem do Kleio
nem conta do Kleio. Esse Mac faz o trabalho e guarda suas conversas, arquivos e memórias. Seus outros
dispositivos se conectam a ele. Assim, onde quer que você esteja, é o mesmo Kleio.

| Dispositivo                                              | Para que serve                                                                                                                           |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Um Mac mini**, ou qualquer Mac que fique ligado        | A casa do Kleio. Está sempre acordado, então seus especialistas trabalham na hora certa e as tarefas longas terminam enquanto você dorme |
| **Seu notebook**, se você precisar de um                 | O app completo para quando você viaja. Comece algo, feche a tampa, e o Mac de casa continua                                              |
| **Seu iPhone** ([em breve](#kleio-para-iphone-em-breve)) | O Kleio no seu bolso. Veja o que terminou, responda a uma pergunta ou comece algo novo                                                   |

Por que montar assim?

- **O trabalho não para quando você para.** Um notebook entra em repouso quando você fecha a tampa. Um
  Mac mini pode ficar ligado dia e noite.
- **Não há nada para sincronizar.** Comece uma conversa no notebook e continue no celular. É a mesma
  conversa, com os mesmos arquivos, os mesmos especialistas e a mesma memória.
- **Continua sendo seu.** Tudo fica guardado no seu próprio Mac, e a conexão com seus outros
  dispositivos tem criptografia de ponta a ponta.

**Só tem um Mac?** É tudo de que você precisa. O Kleio roda nele sozinho e funciona sempre que ele
está acordado. Você pode [conectar um segundo Mac](#instalação) se quiser que o trabalho continue com
a tampa fechada.

## Especialistas (Specialists): um time que trabalha enquanto você descansa

<p align="center">
  <img src="docs/screenshots/kleio-specialists.webp" alt="O templo dos especialistas: sete pequenos personagens em pedestais, com Courier trabalhando agora, Ledger pedindo ajuda e Gardener dormindo" width="100%">
</p>

Dê um nome e uma função a cada especialista, em palavras simples: _"Todo dia útil, às 7h30, me mande
as três notícias mais importantes."_ A partir disso, o Kleio monta a agenda. Você pode pedir para
receber avisos só quando for importante.

E aqui vem a ousadia: **cada especialista tem sua própria IA.** Coloque seu pesquisador em um modelo
privado e seu redator no Claude.

### Junte o time em um grupo

<p align="center">
  <img src="docs/screenshots/kleio-group-chat.webp" alt="Uma conversa em grupo para planejar um jantar da equipe: Ledger confere se as opções cabem no orçamento e passa a vez para Quill, que está escrevendo o convite" width="100%">
</p>

Peça uma vez só, e eles passam o trabalho de um para o outro. Aqui, o Scout encontrou os restaurantes,
o Ledger conferiu se cabiam no orçamento e o Quill está escrevendo o convite. Até oito especialistas
podem dividir a mesma sala.

## Código (Code): passe o trabalho e acompanhe cada passo

<p align="center">
  <img src="docs/screenshots/kleio-code.webp" alt="Uma sessão de código: o Kleio explica como corrigiu uma cobrança em dobro, lista os sete passos que seguiu e mostra as linhas alteradas ao lado da conversa" width="100%">
</p>

Aponte o Kleio para um projeto e diga o que você quer. Ele lê o código, faz as mudanças e roda as
verificações.

- **Veja exatamente o que mudou.** Alterações, branches, issues e pull requests ficam ao lado da
  conversa. Faça commit, push e merge dali mesmo. Cada ação pede sua confirmação uma vez.
- **Pergunte sem interromper.** Comece uma mensagem com `@help`, e o Helper responde enquanto o
  trabalho continua. Ele pode ler seu projeto, mas não pode alterá-lo.
- **Conte com um segundo olhar.** Ative o Autopilot, e o Helper revisa cada execução concluída. Se
  algo precisar de correção, ele manda de volta.
- **Combine o plano antes.** Aceite, dê sua opinião ou rejeite antes que qualquer código seja escrito.
- **Proteja seu trabalho.** O Kleio procura comandos destrutivos, como um `git reset --hard` que
  apagaria suas alterações, e se recusa a executá-los.

Essas verificações são uma proteção, não um ambiente isolado (sandbox). O Kleio executa comandos com o
seu usuário e pode usar as contas conectadas nesse Mac, incluindo a do GitHub.

## Animação (Motion) e Metas (Goals)

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kleio-motion.webp" alt="Boas-vindas da Animação, em um palco de teatro: sua ideia, na tela">
      <h3>Animação: sua ideia em vídeo</h3>
      <p>Descreva o que quer e receba um MP4 pronto. O Kleio faz algumas perguntas simples, desenha cada cena e monta a animação.</p>
      <p>Faça um vídeo de lançamento de produto, um tour do app a partir das suas capturas de tela, um vídeo do seu site de verdade ou um antes e depois.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kleio-goals.webp" alt="Boas-vindas das Metas, com um templo ao nascer do sol: me dê algo grande">
      <h3>Metas: para o que não dá para fazer de uma vez só</h3>
      <p>Diga aonde você quer chegar. Você aprova o plano e dá a partida. O Kleio leva tudo até o fim e, quando o trabalho se divide em partes, chama um time de ajudantes.</p>
      <p>Quando uma etapa do trabalho termina, você vê como ela terminou e o que foi verificado.</p>
    </td>
  </tr>
</table>

## Agente de voz (Voice agent): converse com o seu trabalho

<p align="center">
  <img src="docs/screenshots/kleio-voice.webp" alt="Uma chamada de voz: a marca do Kleio dentro de uma coroa de louros enquanto ele conta o que terminou, o que ainda está em andamento e o que precisa de você" width="100%">
</p>

Pressione ⌘⇧B e fale. O Kleio conta o que terminou, o que falhou e o que precisa de você. Ele pode
colocar um relatório na tela enquanto você fala, pesquisar na web ou escrever um prompt, ler o texto
para você e enviar assim que você disser sim.

O agente de voz precisa da sua própria chave de API da OpenAI.

## Conversa (Chat): uma resposta que dá para usar

<p align="center">
  <img src="docs/screenshots/kleio-chat.webp" alt="Uma conversa que compara três orçamentos de notebooks em uma tabela, com uma recomendação clara e, ao lado, o que o Kleio tem na memória" width="100%">
</p>

Solte documentos ou um monte de fotos e pergunte. Configure o Brain, e o Kleio se lembra do que
importa sobre você. Você pode ver tudo o que ele tem na memória, bem ao lado da conversa.

## E tem mais

|                                        |                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Conecte seus apps**                  | Gmail, Notion e outros, pelo Composio, com sua própria chave                                                |
| **Adicione suas próprias ferramentas** | Conecte servidores MCP em **Settings → Tools** (Configurações → Ferramentas)                                |
| **Dite em qualquer lugar**             | Fale em qualquer caixa de conversa. O Whisper transforma a fala em texto no seu próprio Mac                 |
| **Abra arquivos no Kleio**             | PDFs, Markdown, arquivos CSV e imagens, sem sair do app                                                     |
| **Crie imagens**                       | Peça uma durante uma sessão, depois de conectar a OpenAI                                                    |
| **Consulte código real**               | O Steroids dá ao seu agente de código uma biblioteca gratuita de código aberto que funciona offline         |
| **Continue de onde parou**             | Os rascunhos ficam guardados em cada conversa, e cada seção conta o que aconteceu enquanto você estava fora |
| **Rádio pela internet**                | Porque alguns trabalhos pedem uma trilha sonora                                                             |

## Você escolhe a IA

<p align="center">
  <img src="docs/screenshots/kleio-providers.webp" alt="Provedores de IA nas configurações: modelos privados em um quadro próprio, depois Anthropic, OpenAI, xAI e Moonshot conectados, e outros para adicionar" width="100%">
</p>

Conecte quantas quiser em **Settings → AI providers** (Configurações → Provedores de IA).

| O que conectar                                                          | Como                                                                                                                       |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Claude (Anthropic)                                                      | Adicione uma chave de API da Anthropic. Cobrança por token, [separada de qualquer plano do Claude](docs/claude-api-key.md) |
| ChatGPT (OpenAI)                                                        | Entre com sua conta. Usa o plano que você já tem                                                                           |
| Grok (xAI)                                                              | Entre com o SuperGrok ou o X Premium, ou adicione uma chave de API                                                         |
| Kimi (Moonshot)                                                         | Entre com um plano Kimi For Coding, ou adicione uma chave de API                                                           |
| Z.AI (GLM), MiniMax, DeepSeek, Sakana, OpenRouter, Hugging Face         | Adicione uma chave de API                                                                                                  |
| Xiaomi MiMo                                                             | Adicione uma chave do Token Plan ou de API Credits                                                                         |
| Ollama                                                                  | Roda no seu próprio Mac. Sem chave                                                                                         |
| LM Studio, llama.cpp, vLLM ou qualquer servidor compatível com a OpenAI | Adicione o endereço dele                                                                                                   |
| Tinfoil                                                                 | Configure manualmente no Mac que roda o Kleio                                                                              |

### A privacidade preocupa você?

Você tem duas formas de manter suas conversas longe das grandes empresas de IA.

- **Rode um modelo por conta própria.** Instale o [Ollama](https://ollama.com), e o Kleio o encontra.
  Quer outro modelo? Pesquise no Hugging Face dentro do Kleio e baixe um. Suas conversas ficam na sua
  máquina.
- **Use o Tinfoil.** Seus prompts são processados dentro de um hardware lacrado que nem a própria
  Tinfoil consegue ler, e o código dela é aberto para você poder conferir. O Kleio marca os modelos
  dela como **Private** (privado). [Mais sobre o Tinfoil](https://docs.tinfoil.sh/introduction).

Duas observações sinceras. Quando você escolhe um provedor na nuvem, suas mensagens vão para essa
empresa. E o agente de voz roda na OpenAI, então o que ele lê vai para a OpenAI.

## Kleio para iPhone: em breve

<p align="center">
  <img src="docs/screenshots/kleio-iphone.webp" alt="Kleio para iPhone, em desenvolvimento: a tela inicial, um especialista trabalhando e uma conversa em grupo" width="100%">
</p>

**O app para iPhone chega em breve.** É o mesmo Kleio, no seu bolso. Veja como estão as coisas,
responda a perguntas e envie novos trabalhos de onde estiver, enquanto seu Mac estiver acordado e
conectado. Ele já roda no meu próprio celular.

## O motor por baixo do capô

O Kleio é construído sobre o **GG Coder**, o agente de código do
[GG Framework](https://github.com/KenKaiii/gg-framework), de Ken Kai. O autor colocou seu agente para
correr contra outros 19 agentes de código, todos com o mesmo modelo de IA. **O dele terminou em
primeiro e foi o que menos consumiu.**

Para ser transparente:

- Esse resultado é do GG Coder, não do Kleio. O Kleio em si não participou de nenhuma corrida.
- O motor do Kleio vem de uma versão anterior do GG Coder, com uma seleção de correções posteriores e
  minhas próprias mudanças.
- Depois disso, Ken Kai fez uma corrida mais recente. Ela está no
  [README atual dele](https://github.com/KenKaiii/gg-framework#readme).

<details>
<summary><strong>Veja os 20 agentes</strong></summary>

| Agente             | Tempo para a suíte completa | Consumo por suíte | GG Coder em comparação             |
| ------------------ | --------------------------- | ----------------- | ---------------------------------- |
| **GG Coder**       | **99 s**                    | **$0.015**        |                                    |
| Codewhale          | 110 s                       | $0.022            | 10% mais rápido, 32% menos consumo |
| Kimi Code          | 120 s                       | $0.029            | 18% mais rápido, 47% menos consumo |
| GitHub Copilot CLI | 125 s                       | $0.027            | 21% mais rápido, 44% menos consumo |
| Goose              | 126 s                       | $0.021            | 22% mais rápido, 27% menos consumo |
| ForgeCode          | 138 s                       | $0.042            | 28% mais rápido, 63% menos consumo |
| Claude Code        | 141 s                       | $0.039            | 30% mais rápido, 60% menos consumo |
| Factory Droid      | 144 s                       | $0.026            | 32% mais rápido, 40% menos consumo |
| Crush              | 153 s                       | $0.038            | 36% mais rápido, 59% menos consumo |
| Dirac              | 154 s                       | $0.030            | 36% mais rápido, 48% menos consumo |
| Mistral Vibe       | 155 s                       | $0.037            | 36% mais rápido, 58% menos consumo |
| DeepSeek-Reasonix  | 157 s                       | $0.026            | 37% mais rápido, 40% menos consumo |
| Oh My Pi           | 167 s                       | $0.031            | 41% mais rápido, 50% menos consumo |
| Xum                | 172 s                       | $0.047            | 43% mais rápido, 68% menos consumo |
| Prime Agent        | 176 s                       | $0.031            | 44% mais rápido, 51% menos consumo |
| Docker Agent       | 176 s                       | $0.023            | 44% mais rápido, 33% menos consumo |
| Deep Agents        | 189 s                       | $0.041            | 48% mais rápido, 62% menos consumo |
| Hermes Agent       | 191 s                       | $0.040            | 48% mais rápido, 61% menos consumo |
| Qwen Code          | 212 s                       | $0.063            | 54% mais rápido, 76% menos consumo |
| jcode              | 236 s                       | $0.058            | 58% mais rápido, 74% menos consumo |

<sub>Todos os agentes com o Claude Haiku 5.5, em mais de 3.000 execuções de teste. A tabela é de uma única corrida, em 25 de outubro de 2026: 7 tarefas, 5 execuções cada, todos os agentes em uma versão atual.</sub>

A tabela e a nota abaixo dela são de Ken Kai, sem alterações além da tradução, retiradas do
[README dele](https://github.com/KenKaiii/gg-framework/blob/c1aa287bdeea5243dfc8091dd6efa6d649449146/README.md).

</details>

## Instalação

Você precisa de um Mac com chip Apple (M1 ou posterior) e macOS 14 ou posterior. Não há versão para
Intel, Windows ou Linux.

1. **[Baixe o Kleio](https://github.com/fmckie/kleio/releases/latest).** Em **Assets** (arquivos),
   escolha o arquivo que termina em `.dmg`, abra-o e arraste o Kleio para a pasta Aplicativos.
2. **Abra o Kleio e escolha Get started on this Mac (Começar neste Mac).** Ele configura um serviço em
   segundo plano e abre de novo. Você não precisa de um segundo Mac.
3. **Escolha sua IA e entre com sua conta.** Você não precisa de uma chave de API se entrar com uma
   conta compatível, mas seu provedor pode exigir um plano pago.
4. **Peça alguma coisa.** Digite uma pergunta ou edite uma sugestão e envie.

O Kleio para Mac se atualiza sozinho.

> [!IMPORTANT]
> Já tem um host do Kleio rodando? Mantenha o host e os dados dele. Não o redefina nem remova as
> travas (locks) dele para tentar a configuração de novo. Se a configuração pedir uma recuperação,
> pare ali e preserve seu Mac e seus arquivos originais.

<details>
<summary><strong>Mantenha o trabalho em andamento com o notebook fechado</strong></summary>

O Mac em que o Kleio roda é chamado de **host**. Pode ser o seu notebook. Se você quer que o trabalho
continue com a tampa fechada, rode o Kleio em outro Mac que fique acordado e conecte seu notebook a
ele.

1. No Mac que fica acordado, instale o Kleio seguindo os passos acima. Se ele já roda um host,
   atualize esse host primeiro: atualizar só o notebook não consegue restringir um host mais
   antigo.
2. Nele, abra **Settings → Devices → Pair a device** (Configurações → Dispositivos → Parear um
   dispositivo). Para conversar e programar à distância, selecione **Grant admin access to my own
   device for chat and remote coding** (dar acesso de administrador ao meu próprio dispositivo).
3. Escolha **Show pairing code** (mostrar o código de pareamento) e depois **Copy pairing text**
   (copiar o texto de pareamento). Não compartilhe esse texto.
4. No notebook, escolha **Connect to another Mac** (conectar a outro Mac), cole o texto e confirme o
   host.
5. Aprove o notebook no outro Mac, somente se os códigos dos dispositivos forem iguais.

**Pareie apenas seus próprios dispositivos.** Dispositivos com acesso de administrador compartilham
conversas e arquivos, podem gerenciar dispositivos e podem publicar usando a conta do GitHub do host.
Dispositivos padrão só podem ver o status da conexão e se desconectar, e nunca são promovidos
automaticamente. Revise seus dispositivos pareados e revogue o acesso dos que você não controla mais.

O host roda o Kleio e guarda as conversas. Se ele entrar em repouso ou perder a conexão, acorde-o e
restabeleça a conexão. Espere o notebook se reconectar antes de tentar parear de novo.

[Guia de configuração do host e de pareamento](packages/kleio-host/README.md)

</details>

## Links

- [Novidades](https://github.com/fmckie/kleio/releases)
- [Relatar um bug](https://github.com/fmckie/kleio/issues)
- [Relatar um problema de segurança de forma privada](SECURITY.md)
- [Contribuir com o Kleio](CONTRIBUTING.md), e nosso [código de conduta](CODE_OF_CONDUCT.md)
- [Guia de configuração do host e de pareamento](packages/kleio-host/README.md)
- [Kleio Coder, o mesmo motor no seu terminal](packages/ggcoder/README.md)
- [Como o Kleio para Mac é assinado e lançado](gg-app/DISTRIBUTION.md)

<details>
<summary>Compilar a partir do código-fonte</summary>

Você precisa do Node.js 22, do pnpm 10 e dos
[pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/fmckie/kleio.git
cd kleio
pnpm install
node gg-app/scripts/kleio/cli.mjs dev  # checkout confiável em ~/kleio, macOS 14+
```

No dia a dia, use [o fluxo de trabalho isolado no Mac](docs/kleio-development.md): `kleio status` para
ver a sessão ativa e o armazenamento, `kleio dev` para editar, `kleio clean` para revisar o
armazenamento e `kleio install` somente para promover uma versão local de forma explícita. Use
`kleio install --check` para verificar os pré-requisitos sem alterar o app instalado.
Para testes descartáveis de primeiro uso, veja
[Desenvolver com um host local](packages/kleio-host/README.md#develop-against-a-local-host).

```bash
pnpm build      # build all packages (gg-ai → gg-agent + gg-core → ggcoder)
pnpm check      # verificação de tipos
pnpm test       # vitest
pnpm lint
```

O Kleio para iPhone também é compilado a partir daqui. Ele precisa do Xcode, da sua própria equipe de
desenvolvedor da Apple e do iOS 18 ou posterior: `DEVICE=<udid> pnpm --filter gg-app ios:device`.

</details>

## Créditos

O Kleio é construído sobre o [GG Framework](https://github.com/KenKaiii/gg-framework), de Ken Kai. Não
projetei o Kleio do zero. Peguei o motor e o app dele e os transformei no Kleio. Depois acrescentei o
host, a ligação entre seus dispositivos, os especialistas, a voz e o app para iPhone.

Tudo o que o Kleio aproveitou de lá foi publicado sob a licença MIT. O Kleio também tem licença MIT, e
o arquivo [LICENSE](LICENSE) mantém o aviso de direitos autorais original de Ken Kai ao lado do aviso
do Kleio.

Agradeço também a **creativeprofit22**, que escreveu a parte da rádio pela internet que toca o som no
Windows de dentro do WSL.

<sub>As capturas de tela mostram a interface do Kleio 2.4.0. Os projetos, as pessoas e as conversas são fictícios.</sub>
