# Gama Class

Portal de aulas de música (Teclado, Violão, Ukulele e Violino): vitrine, agendamento com horários livres, pagamento por Pix ou dinheiro, área do aluno e painel do professor.
Stack: HTML, CSS e JavaScript puro (módulos ES) com Supabase (Postgres, Auth, Storage e RLS). Sem build.

## Banco de dados (Supabase)

1. Projeto novo: rode `supabase/schema.sql` e depois `supabase/seed.sql` no SQL Editor.
2. Projeto já existente: rode `supabase/migracao_producao.sql`. Ela é idempotente, alinha funções, RLS, permissões e índices ao schema e não apaga dados.
3. Rode `supabase/notificacoes.sql` (depois do passo 1 ou 2; rode de novo se repetir a `migracao_producao.sql`, que recria as políticas).
4. Em `js/config.js`, informe a URL e a chave pública (`sb_publishable_...`) do projeto. Nunca use a chave secreta no front-end.

## Notificações

- **App aberto:** o Supabase Realtime entrega o aviso na hora, com som, vibração (Android) e um aviso na tela. O sino no topo mostra o histórico e as preferências de som e vibração.
- **App fechado:** Web Push. Publique a função `supabase/functions/enviar-push` (sem verificação de JWT, ela se autentica pelo cabeçalho `x-segredo`). Ela gera as chaves VAPID sozinha na primeira chamada e as guarda na tabela `segredos_push`, que só ela e o banco leem. Nenhuma chave vai para o repositório.
- Quem recebe: o professor, ao chegar pagamento, comprovante, aula marcada ou reagendada, dúvida ou pedido de ajuda. O aluno, ao ter pagamento confirmado ou recusado, aula cancelada, tarefa nova ou dúvida respondida.
- Cada pessoa ativa os avisos do aparelho no sino (**Ativar avisos neste aparelho**). No iPhone/iPad é preciso instalar o app na Tela de Início antes.
- O iPhone não oferece vibração pelo navegador: ao chegar a notificação, quem vibra é o sistema, conforme os Ajustes do aparelho.

## Primeiro uso

1. Abra o app, entre em **Área do Aluno** e crie sua conta.
2. Torne a conta professor no SQL Editor: `update perfis set papel = 'admin_professor' where email = 'SEU_EMAIL';`
3. Recarregue a página. O botão **Professor** aparece no menu.
4. Em **Professor > Escola e Pix**, preencha chave, tipo, beneficiário e cidade. Em **Horários**, cadastre sua disponibilidade. Sem horários, o aluno não consegue agendar.
5. Em Supabase, Authentication > URL Configuration, informe o endereço onde o site será publicado.

## Publicação

Qualquer hospedagem estática serve (Vercel, Netlify, GitHub Pages). A raiz do repositório é a raiz do site.
Em Android e iPhone o site pode ser instalado como app (PWA).

## Regras de negócio

- O crédito é abatido quando o professor conclui a aula ou registra falta. Cancelamento pelo professor mantém o crédito.
- Aula reservada antes do pagamento só é confirmada quando o professor aprova o Pix ou o dinheiro.
- Pagamentos, matrículas e aulas só mudam por funções do banco, nunca por escrita direta do app.
- Cada aluno pode ter no máximo 3 pagamentos pendentes.
- Anotações do professor ficam em tabela privada, sem acesso do aluno.
