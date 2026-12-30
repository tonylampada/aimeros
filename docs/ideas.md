# Ideias

## Combinadas, ainda não feitas

- [ ] **Extensão no Safari** (iPad e iPhone): precisa de um Mac com Xcode.
- [ ] **Login dentro do painel browser**: sites como o Slack abrem deslogados no iframe (cookies de terceiros).
- [ ] **Antigravity no gasto e nos limites** (caminho B do agy): os tokens das conversas do agy (o `transcript_full.jsonl` que o chat já lê) entram em Usage by space, com a divisão Claude / Codex / Antigravity, e a quota semanal (`agy usage --json`) entra nas barras de limite do menu. Falta a tabela de preços oficial dos modelos Gemini; sem ela, os tokens aparecem como "sem preço". Esforço pequeno.

## Ideias

- [ ] **Resumo de canal do Slack**: um digest de um canal (ou das menções do dia) feito por um agente, sob demanda ou num schedule, entregue como notificação ou num painel. O plugin já lê threads e busca; a história do canal paginada já existe (a tela de canal); falta um verbo de leitura para o agente (`aimeros slack read <canal> --since`).
- [ ] **Busca**: procurar em todas as conversas e transcrições ("onde a gente falou do VAPID?") e pular para a mensagem.
- [ ] **Compartilhar para o AimerOS no iOS**: o "Compartilhar" de qualquer app manda texto ou link para um agente. É um web share target do app na Tela de Início, sem Xcode.
- [ ] **Resumo do space**: ao abrir um space parado há horas, um parágrafo com o que cada conversa fez e onde parou.
- [ ] **Retomar conversa encerrada**: reabrir uma conversa que terminou (`claude --resume`) com um toque.
- [ ] **Aviso de contexto quase cheio**: o anel de contexto já existe; falta avisar perto de lotar.
- [ ] **Pré-carregar conversas trabalhando**: o cache do chat no browser guarda as que você abriu; carregar também as que estão trabalhando, para trocar sem espera.
- [ ] **Alerta de gasto**: aviso quando um space ou schedule passa de um valor por dia (os dados já estão em Usage by space).
- [ ] **Música ambiente no AimerOS inteiro, seguindo os agentes**: hoje a música do Infinitary só toca dentro do plugin Fly e segue o voo. A ideia original dela é seguir a tripulação: calma com ninguém trabalhando, a bateria entra com um ou dois agentes, a melodia com três ou mais, um sino quando um agente fica esperando por você e um arpejo quando um trabalho termina (`player.waiting()` e `player.merged()` já estão portados em `plugins/fly/views/music/`). Seria um botão de som no topo, com estilo e volume por aparelho, calando durante o ditado e a leitura em voz alta.

Prioridade sugerida: compartilhar no iOS e busca, nessa ordem.

## Lacunas do sistema de plugins

Achadas ao fazer o plugin de xadrez só com o guia. As resolvidas estão em `done.md`; estas ficaram abertas.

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

Achadas ao fazer o plugin GPS:

- [ ] **O app deveria manter a tela acesa durante a navegação** (`isIdleTimerDisabled`): no Safari a página segura a tela com `navigator.wakeLock` (pelo `A.wakeLock`); no app não se sabe se a WKWebView concede, e o app não segura por conta própria. Falta uma mensagem da ponte nativa (página → app) "segure a tela".
- [ ] **Sem posição em segundo plano**: a posição só é lida com o painel do GPS na frente e a tela acesa. Tela bloqueada, outro app na frente, ou o AimerOS em outra aba, e o mapa para; os avisos ao agente param junto. Só um app nativo com localização em segundo plano resolve; a página não tem como.
- [ ] **Permissões dentro do iframe da tela são incertas**: a tela roda em iframe sandboxed de origem opaca, e nenhum navegador garante pergunta de permissão, resposta lembrada ou wake lock para origem opaca (`allow="geolocation *; screen-wake-lock *"` é dado, mas não se pode contar com ele). Por isso a página do AimerOS faz o pedido e repassa pela ponte. A câmera já tem o seu (`A.camera`, permissão `camera`: fotos, não vídeo). O mesmo vai valer para microfone, Bluetooth, notificações: cada um precisa de um caminho próprio pela ponte.
- [ ] **Não foi verificado em aparelho de verdade**: iOS Safari, Android e a WKWebView do app não foram testados com GPS real; os testes usam a posição falsa do Chrome. Em especial: se o iOS pergunta a localização de novo a cada visita, e se o `wakeLock` volta depois de a página ir para o fundo.
- [ ] **O plugin não fala na ligação sem o agente**: durante a ligação nativa a página fica muda (`setAllMediaPlaybackSuspended`) e o `A.say` responde `false`. A manobra vira uma linha para o agente (`ctx.tell`), que custa um turno dele, chega com o atraso da resposta e pode se perder se ele estiver no meio de outra coisa. Falta um caminho para o plugin entregar um texto curto direto à voz da ligação (o app fala, sem turno do agente).
- [ ] **A tela não sabe se há ligação ou voz ativa**: só descobre quando o `A.say` devolve `false`. Faltam `A.call` (há ligação? com quem?) e um evento quando começa e termina, para o plugin escolher antes entre falar e avisar o agente. E o `A.say` responde `true` assim que a frase entra na fila: se a voz não está configurada ou o áudio do navegador está travado, a tela acha que falou e o agente não é avisado.
- [ ] **O toque dentro da tela não destrava o áudio da página no iOS**: o toque acontece no iframe, e o áudio é da página de fora, então a primeira frase do `A.say` pode sair muda no iPhone até o usuário tocar em algo do próprio AimerOS. Não verificado em aparelho.
- [ ] **`ctx.tell` sem prioridade nem validade**: um aviso de manobra que chega 30 s atrasado é pior que nenhum, e não há como dizer "descarte se não entregar em 10 s" nem "isto substitui o aviso anterior". Também não há como saber se o agente falou.
- [ ] **A linha do plugin entra na conversa como se o usuário tivesse digitado** (já listada acima): numa viagem de uma hora são dezenas de linhas "🧭 GPS" no histórico. O plugin limita (uma por manobra, só com o mapa seguindo, configurável), mas falta um canal lateral para o agente que não suje a conversa.
- [ ] **A tela não pode pedir nada a outros servidores com identificação**: o iframe usa `referrerpolicy=no-referrer` e origem opaca, e os tiles do OpenStreetMap exigem `Referer` ou `User-Agent`. Todo pedido teve de passar pelo backend (proxy com cache). Faz sentido para a privacidade, mas cada plugin que mostra imagens de fora refaz esse proxy; falta um `ctx.proxy` pronto (cache em disco, limite de taxa, tipos aceitos).
- [ ] **`A.refFor` não recebe onde o ponteiro está**: só o elemento. Num mapa (ou num canvas) o que importa é o ponto; o plugin teve de pôr uma marquinha invisível sob o ponteiro e mandar o alvo olhar de novo, como o plugin Browser faz. Falta `A.refFor(el, { x, y })`.
- [ ] **Sem empurrão do servidor para a tela** (já listada acima como `ctx.emit`): o mapa mantém um `A.stream` aberto só para saber que o agente mudou a rota ou pôs um pino, e reabre quando cai.
- [ ] **O backend não sabe quais painéis seus estão abertos, nem em que aparelho**: o plugin descobre que há um painel quando ele manda a posição. `aimeros gps where` não consegue dizer "o painel está aberto mas escondido" em vez de "sem posição".
- [ ] **Links para fora tiram o mapa da frente**: num painel de navegação, qualquer link que abra o navegador é um risco para quem dirige. O plugin não tem nenhum (o crédito do mapa é texto), mas o sistema não tem como uma tela dizer "nunca saia deste painel", e os links do SETUP.md abrem o navegador.
- [ ] **Settings só globais** (já listada acima): carro, bicicleta ou a pé, e falar ou não as manobras, são escolhas da viagem e do aparelho, não do servidor inteiro; e uma tela não pode gravar um setting, então não há um botão "a pé" no próprio mapa.
- [ ] **Só o formato do OSRM é lido**: Valhalla e GraphHopper ficaram de fora (o endereço do servidor é configurável, mas a resposta tem de ser a do OSRM). Sem paradas no meio do caminho, sem rotas alternativas, sem trânsito, sem limite de velocidade, sem faixa a usar.
- [ ] **Mapa só com internet**: os tiles ficam em cache por uma semana, mas não há como baixar uma região antes de sair; sem sinal, o que não foi visto fica em branco e a rota não recalcula.
- [ ] **Posição é dado sensível e o sistema não tem um lugar para isso**: o plugin decidiu sozinho não gravar nem logar. Falta o manifesto poder declarar "este plugin lida com dado sensível" para o AimerOS garantir (nada no log do servidor, nada no estado, aviso em Settings).

## Agentes que conhecem o AimerOS

- [ ] **Card "seus agentes ainda não conhecem o AimerOS"**: o app checa se as skills estão instaladas e atualizadas (core + uma por plugin ligado); se faltar, mostra um card com botão Instalar (o mesmo que `aimeros skill install`). Ligar um plugin oferece instalar a skill dele. Opt-in, um clique, sem mexer no system prompt. Hoje o agente só sabe do AimerOS se alguém rodou o comando.

## Pendente

- [ ] **node-pty no Mac**: `spawn-helper` sem permissão de execução derruba o servidor ao abrir um terminal; tratar o erro e corrigir a permissão na instalação.
- [ ] **Voz na extensão e na CLI**: ainda ignoram a velocidade por voz.
