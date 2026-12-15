# Ideias

## Combinadas, ainda não feitas

- [x] **Regras de notificação automática**: push quando o agente trava esperando você ou termina um turno longo, só se nenhum aparelho estiver com o aimeros visível. A base (push, presença dos sons, mudo por space) já existe.
- [ ] **Extensão no Safari** (iPad e iPhone): precisa de um Mac com Xcode.
- [ ] **Login dentro do painel browser**: sites como o Slack abrem deslogados no iframe (cookies de terceiros).

## Ideias

- [ ] **Busca**: procurar em todas as conversas e transcrições ("onde a gente falou do VAPID?") e pular para a mensagem.
- [ ] **Caixa de pendências**: uma tela com tudo que espera você (agentes travados, perguntas, mensagens destacadas não vistas, schedules que falharam), por space.
- [ ] **Anexar do celular para o agente**: foto, arquivo ou print direto pelo chat.
- [ ] **Compartilhar para o aimeros no iOS**: o "Compartilhar" de qualquer app manda texto ou link para um agente. É um web share target do app na Tela de Início, sem Xcode.
- [ ] **Resumo do space**: ao abrir um space parado há horas, um parágrafo com o que cada conversa fez e onde parou.
- [ ] **Custo e contexto**: quanto de contexto cada conversa já usou e quanto gastou, com aviso perto de lotar.
- [ ] **Retomar conversa encerrada**: reabrir uma conversa que terminou (`claude --resume`) com um toque.

Prioridade sugerida: regras de notificação, compartilhar no iOS e caixa de pendências, nessa ordem. Os três atacam o "não precisar ficar olhando".

## Pendente

- [ ] Rever o PR 3 (Codex no mac) agora que o PR #1 trouxe a árvore de processos sem `/proc`.
