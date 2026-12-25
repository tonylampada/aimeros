# Ideias

## Combinadas, ainda não feitas

- [ ] **Extensão no Safari** (iPad e iPhone): precisa de um Mac com Xcode.
- [ ] **Login dentro do painel browser**: sites como o Slack abrem deslogados no iframe (cookies de terceiros).
- [ ] **Antigravity no gasto e nos limites** (caminho B do agy): os tokens das conversas do agy (o `transcript_full.jsonl` que o chat já lê) entram em Usage by space, com a divisão Claude / Codex / Antigravity, e a quota semanal (`agy usage --json`) entra nas barras de limite do menu. Falta a tabela de preços oficial dos modelos Gemini; sem ela, os tokens aparecem como "sem preço". Esforço pequeno.

## Ideias

- [ ] **Resumo de canal do Slack**: um digest de um canal (ou das menções do dia) feito por um agente, sob demanda ou num schedule, entregue como notificação ou num painel. O plugin já lê threads e busca; faltam um verbo de leitura para o agente (`aimeros slack read <canal> --since`) e a história do canal paginada.
- [ ] **Busca**: procurar em todas as conversas e transcrições ("onde a gente falou do VAPID?") e pular para a mensagem.
- [ ] **Compartilhar para o AimerOS no iOS**: o "Compartilhar" de qualquer app manda texto ou link para um agente. É um web share target do app na Tela de Início, sem Xcode.
- [ ] **Resumo do space**: ao abrir um space parado há horas, um parágrafo com o que cada conversa fez e onde parou.
- [ ] **Retomar conversa encerrada**: reabrir uma conversa que terminou (`claude --resume`) com um toque.
- [ ] **Aviso de contexto quase cheio**: o anel de contexto já existe; falta avisar perto de lotar.
- [ ] **Pré-carregar conversas trabalhando**: o cache do chat no browser guarda as que você abriu; carregar também as que estão trabalhando, para trocar sem espera.
- [ ] **Alerta de gasto**: aviso quando um space ou schedule passa de um valor por dia (os dados já estão em Usage by space).
- [ ] **Música ambiente no AimerOS inteiro, seguindo os agentes**: hoje a música do Infinitary só toca dentro do plugin Fly e segue o voo. A ideia original dela é seguir a tripulação: calma com ninguém trabalhando, a bateria entra com um ou dois agentes, a melodia com três ou mais, um sino quando um agente fica esperando por você e um arpejo quando um trabalho termina (`player.waiting()` e `player.merged()` já estão portados em `plugins/fly/views/music/`). Seria um botão de som no topo, com estilo e volume por aparelho, calando durante o ditado e a leitura em voz alta.

Prioridade sugerida: compartilhar no iOS e busca, nessa ordem.

## Feito

- [x] **Plugin Browser** (embutido, desligado por padrão): um Chrome de verdade roda headless na máquina do AimerOS; os agentes dirigem por CDP (`aimeros browser endpoint`, `http://127.0.0.1:9333`) e você assiste ao vivo num painel e assume quando quiser: mouse, teclado, colar, rolar, e no celular toque, arrasto, pinça para ampliar e um botão de teclado. O painel diz quem está dirigindo ("Agent driving" ou "You're driving"), lista as abas, tem barra de endereço, voltar, avançar e recarregar, e segue a aba em que o agente está ("Follow agent"). O "◎ point at" dá o elemento sob o ponto: papel e nome, texto, um seletor CSS e o endereço da página. O perfil se escolhe em Settings → Plugins → Browser: "AimerOS (new, dedicated)" por padrão, "New profile…" com nome, ou a cópia de um perfil seu do Chrome, Chromium ou Brave (com logins e cookies); usar o perfil no lugar não funciona no Chrome 136+ e a tela diz por quê. Faz login você, no painel; o agente nunca digita sua senha. `aimeros browser open [url]`. Novos para quem faz plugin: `A.stream` / `ctx.stream` (uma rota que continua falando), select com opções dadas pelo backend (`dynamic`, `custom`) e `exports.configured`.
- [x] **Plugin Fly** (embutido, desligado por padrão): o Fly With Me do Kun Chen num painel, com a música ambiente sintetizada do Infinitary (as dez trilhas, com liga/desliga, estilo e volume lembrados). Setas ou WASD pilotam enquanto estão apertadas, Espaço pausa, e no celular dá para pilotar inclinando o aparelho (com zona morta, suavização, "recenter" e um setting para desligar); arrastar com o dedo continua valendo. Enquanto o voo tem o teclado, os atalhos do AimerOS não disparam. Nada vem de CDN: o three.js está dentro do plugin, e as licenças MIT dos três projetos estão em `plugins/fly/LICENSES/`. Novo para quem faz plugin: uma tela pede sensores do aparelho pelo nome no manifesto (`"permissions": ["motion"]`), e só quem pede recebe. `aimeros fly open [seed]`.
- [x] **Tamanho do texto** (Settings → Appearance → Text size): um slider de 80% a 160%, de 5 em 5, com "Default" e uma linha de amostra; a janela inteira acompanha enquanto você arrasta. Vale para tudo que se lê: chat e composer, painéis de markdown, código e arquivos, o terminal (que é reajustado), as listas, o próprio Settings e as telas de plugin (GitHub e Slack acompanham; para quem faz plugin é `--ts` no CSS e `A.textScale`). Fica guardado neste aparelho, não no servidor nem por space: o celular e o computador têm cada um o seu. Ícones e botões mantêm o tamanho, e a 160% num celular de 360 px nada rola de lado.
- [x] **Plugin do Slack** (embutido, desligado por padrão): lê o Slack como você, com o token de usuário (`xoxp-…`) de um app do Slack que você cria no seu workspace; o passo a passo e o manifesto para colar ficam em Settings → Plugins → Slack, "How to set this up". Uma thread abre num painel (autores, mrkdwn, imagens e arquivos pelo servidor, reações, "Open in Slack"), e um clique num permalink do Slack abre ali. Cada mensagem é apontável. O agente deixa um rascunho de resposta (`aimeros slack draft <permalink> "<texto>"`) e só você posta: Send… pergunta, Post reply envia. Inbox (menções, DMs não lidas, mensagens que você marcou com 🔖), busca com os operadores do Slack, links do GitHub abrem no plugin do GitHub, "Investigate" manda a mensagem para a conversa do space, e "Follow" avisa por notificação quando chega resposta numa thread.
- [x] **Instruções de configuração do plugin em Settings** (`"help": "SETUP.md"` no `plugin.json`): um Markdown do próprio plugin aparece dobrado na página dele, "How to set this up", com botão Copy em cada bloco de código. Também novos para quem faz plugin: `ctx.notify` (notificação pelo backend), `A.conv` (a conversa na tela, para a tela mandar algo ao agente certo) e host com `*.` em `contributes.links` (qualquer subdomínio).
- [x] **Apontar dentro das telas de plugin**: o "◎ point at" funciona dentro de qualquer tela de plugin, com mouse e com dedo, no lugar do botão único "Reference this page". O plugin diz o que cada coisa é (`data-aimeros-ref` no elemento, ou a função `A.refFor(el)`), e a referência que vai para o chat leva esse nome e o endereço. No GitHub: linha do diff ("PR #482 · caminho · linha 12 (+)" e o trecho), comentário de thread, check com o link do log, arquivo, commit, PR ou issue na lista. No xadrez: a casa e a peça.
- [x] **Apontar no celular**: no modo "◎ point at", com o dedo você arrasta e uma bolinha acima do dedo mira (o contorno e uma etiqueta mostram o alvo, e a página rola sozinha perto das bordas); ao soltar, ou num toque simples, a escolha fica marcada e uma barra embaixo pede "Use" antes de mandar a referência para o chat. Vale para markdown, código, tabelas, imagens, PDF e páginas HTML; com o mouse nada mudou.
- [x] **O plugin avisa o agente** (`ctx.tell`, `ctx.agent`): o backend de um plugin digita uma linha na conversa do agente que abriu o painel ou rodou o verbo, e sabe quem ele é. Com isso dá para jogar xadrez contra o agente da conversa: você joga no tabuleiro, ele é avisado e responde pela CLI (`aimeros chess move`), sem ninguém digitar "sua vez". O plugin de xadrez fica em `~/.aimeros/plugins/chess/` (fora do repositório) e foi feito seguindo só o guia. `aimeros skill install` passou a instalar as notas de cada plugin ligado como uma skill própria (`aimeros-chess`), para o agente achar o plugin pelo que você pede.
- [x] **Telas do plugin GitHub**: a tela de PR (visão geral, arquivos, diff unificado ou lado a lado, threads, review com confirmação, checks com o log do passo que falhou), a de issue e a lista, no desktop e no celular, com atalhos de teclado e "Send to chat". Links do github.com abrem aqui dentro (`contributes.links`, um mecanismo de qualquer plugin).
- [x] **Plugins**: uma pasta com `plugin.json` acrescenta telas (painéis em iframe isolado), rotas no servidor e verbos na CLI; liga e desliga em Settings → Plugins; guia em `docs/plugins.md` e exemplo em `plugins/examples/hello`. O plugin GitHub embutido usa o `gh` logado na máquina (`aimeros gh pr 123`).
- [x] **Antigravity CLI (agy)**: status, card de bloqueado, chat e troca de modelo e esforço.

- [x] **Diagramas Excalidraw**: um arquivo `.excalidraw` abre num canvas editável no painel, com mouse ou dedo, e salva sozinho no arquivo; o que o agente reescreve aparece no canvas, e "New diagram" cria um em branco.
- [x] **Cartão de bloqueado**: quando o agente trava num menu (permissão, pergunta, plano, limite, confiar na pasta), um cartão no lugar do composer diz o porquê e responde com um toque; some quando ele destrava, daqui ou do terminal.
- [x] **Regras de notificação automática**: push quando o agente trava esperando você ou termina um turno longo, só se nenhum aparelho estiver olhando.
- [x] **Anexar do celular para o agente**: foto, câmera, arquivo ou colar, direto no chat.
- [x] **Custo e contexto**: anel de contexto por conversa e Usage by space (custo por space, schedules à parte, por conversa).
- [x] **De onde veio o som**: marcas "new" e avisos com space e conversa.
- [x] **Limites do Claude e do Codex** no menu do rodapé.
- [x] **Auto-ler no composer** e **velocidade por voz**.
- [x] **Workers e schedules quietos**: conversas filhas não notificam; schedule só avisa quando falha.
- [x] **Tab e space fecham sozinhos** quando os terminais terminam.

## Lacunas do sistema de plugins

Achadas ao fazer o plugin de xadrez só com o guia. As que foram resolvidas estão em "Feito"; estas ficaram abertas.

- [ ] **Skills dos plugins seguem o liga e desliga sozinhas**: hoje é preciso rodar `aimeros skill install` de novo depois de ligar um plugin (e a skill instalada do próprio AimerOS fica velha do mesmo jeito). O servidor poderia manter as skills em dia onde a skill do AimerOS está instalada; cuidado com dois servidores na mesma máquina. Só cobre `~/.claude/skills` por padrão: Codex e agy precisam de `--dir`.
- [ ] **O backend fala com as suas telas** (`ctx.emit` → `A.on`): não há empurrão do servidor para a tela. O tabuleiro espera numa rota (`/told`) e pergunta de novo a cada 4 s para saber se o agente está pensando.
- [ ] **Plugin como visualizador de um tipo de arquivo** (`contributes.files: ["*.pgn"]`): um `.pgn` aberto pelo painel Files ou por `aimeros pane open` abre como texto; só o verbo do plugin abre o tabuleiro.
- [ ] **Tela de arquivo no "+" dos painéis**: `launcher: true` não vale para tela de arquivo, então não há como começar uma partida pela interface; só o agente (ou a CLI) começa.
- [ ] **O backend não sabe o arquivo de um painel**: a tela manda o caminho (`A.pane.file`) e cada plugin confere por conta própria. Falta `ctx.pane(id)` → `{ file, space, by }`, ou rotas que já recebam o painel de quem chamou.
- [ ] **Linha do plugin na conversa aparece como se você tivesse digitado**: o chat não marca que foi o plugin. Uma marca (`<aimeros-plugin id="chess">`) deixaria o chat desenhar diferente e o agente saber a origem.
- [ ] **Sem `ctx.tell` em fila ou com resposta**: se o agente está num diálogo, o aviso é recusado e a tela precisa oferecer "avisar de novo"; não há como esperar o turno do agente terminar (`--wait`).
- [ ] **Settings só globais, e sem "quem é o usuário"**: não há setting por space ou por arquivo, e o AimerOS não tem o nome do usuário; o plugin de xadrez tem um campo "Seu nome".
- [ ] **Sem jeito de testar um plugin de fora do repositório sem saber do harness**: funciona (`test/e2e/harness.js` + link em `t.pluginsDir`), mas é um caminho interno; falta um `aimeros plugins test` ou um pacote do harness.
- [ ] **Arquivos da tela sem cache** (`cache-control: no-store`): uma tela com muitas imagens baixa tudo de novo a cada abertura; o plugin de xadrez pôs as peças dentro de um `.js`. O plugin Fly baixa 1,9 MB (o three.js e o motor) a cada abertura do painel.

## Pendente

- [ ] **node-pty no Mac**: `spawn-helper` sem permissão de execução derruba o servidor ao abrir um terminal; tratar o erro e corrigir a permissão na instalação.
- [ ] **Voz na extensão e na CLI**: ainda ignoram a velocidade por voz.
- [x] Rever o PR 3: bug reproduzido no mac, corrigido em 437b416 (PR 3 e PR 2 fechados).
