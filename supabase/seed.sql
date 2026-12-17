-- Executar após schema.sql. Preços são exemplos; dados Pix são preenchidos no painel.
insert into configuracoes_sistema (id, nome_escola, roteiro_aula_inicial) values (1, 'Gama Class', '[
 {"bloco":1,"titulo":"Acolhimento","minutos":8,"atividades":"Conversar sobre gostos musicais, objetivo e experiência anterior"},
 {"bloco":2,"titulo":"Conhecendo o instrumento","minutos":10,"atividades":"Partes do instrumento, postura e posição das mãos"},
 {"bloco":3,"titulo":"Sondagem","minutos":10,"atividades":"Eco rítmico, grave e agudo, o que o aluno já toca"},
 {"bloco":4,"titulo":"Primeiro som","minutos":15,"atividades":"Tocar um padrão de 2 ou 3 notas com pulso constante"},
 {"bloco":5,"titulo":"Fechamento","minutos":7,"atividades":"Rever, combinar a rotina de estudo e passar a primeira tarefa"}
]') on conflict (id) do nothing;

insert into instrumentos (nome, slug, descricao_curta) values
 ('Violino','violino','Arco, afinação e sonoridade'), ('Teclado','teclado','Melodia, acordes e ritmos'),
 ('Piano','piano','Técnica, leitura e expressão'), ('Violão','violao','Acordes, ritmo e dedilhado'),
 ('Ukulele','ukulele','Primeiras canções com leveza') on conflict (slug) do nothing;
-- Piano fica cadastrado, mas fora da oferta (reative no painel se quiser)
update instrumentos set ativo = false where slug = 'piano';

insert into planos_ofertas (nome, tipo, frequencia_texto, total_aulas, validade_dias, preco) values
 ('Aula Avulsa','avulso','Avulsa',1,null,80), ('Mensal 4 Aulas','recorrente','1x por semana',4,30,280),
 ('Pacote 8 Aulas','pacote_credito','Flexível',8,90,520), ('Plano Diário','recorrente','Diária (dias úteis)',20,30,1100)
on conflict (nome) do nothing;

-- Trilha dos 5 instrumentos (geral): colunas = slug, nível, ordem, módulo, teoria, prática, repertório
insert into ementas_pedagogicas (instrumento_id, nivel, faixa_etaria, ordem, titulo_modulo, conteudo_teorico, conteudo_pratico, repertorio_sugerido)
select i.id, v.n::nivel_aluno, 'geral', v.o, v.t, v.te, v.pr, v.re from (values
 ('piano','basico',1,'Postura e primeiras notas','Teclado, dedilhado, figuras, clave de sol','Cinco dedos, mãos separadas','Ode à Alegria'),
 ('piano','basico',2,'Duas mãos','Clave de fá, compassos, tríades','Melodia com baixo, escala de Dó','Minueto em Sol (Petzold)'),
 ('piano','intermediario',1,'Escalas e acordes','Tonalidades, inversões, cifras','Escalas em duas mãos, arpejos, pedal','Prelúdio em Dó (Bach)'),
 ('piano','intermediario',2,'Expressão e leitura','Dinâmica, articulação, forma','Independência, leitura à primeira vista','Para Elisa (tema)'),
 ('piano','avancado',1,'Técnica e harmonia','Tétrades, modulação','Polirritmia, voicings','Gymnopédie 1 (Satie)'),
 ('piano','avancado',2,'Interpretação','Estilos e análise','Memorização e performance','Noturno Op. 9 n. 2 (Chopin)'),
 ('violao','basico',1,'Primeiros acordes','Cordas, cifras, afinação','Acordes abertos e trocas','Asa Branca'),
 ('violao','basico',2,'Ritmo e dedilhado','Pulso e compasso','Batidas básicas, padrão p-i-m-a','Parabéns a Você'),
 ('violao','intermediario',1,'Pestana e campo harmônico','Graus e tonalidades','Pestanas, transposição','Canções populares escolhidas pelo aluno'),
 ('violao','intermediario',2,'Solo e leitura','Tablatura e escalas','Pentatônica, arpejos','Romance Anônimo'),
 ('violao','avancado',1,'Harmonia aplicada','Tétrades e extensões','Levadas de bossa e samba','Garota de Ipanema'),
 ('violao','avancado',2,'Repertório solo','Arranjo e forma','Baixo e melodia simultâneos','Lágrima (Tárrega)'),
 ('violino','basico',1,'Base do violino','Cordas e ritmo','Postura, arco em cordas soltas, 1º ao 3º dedo','Brilha, Brilha, Estrelinha'),
 ('violino','intermediario',1,'Afinação e arco','Escalas maiores','Golpes de arco, ligaduras','Minueto (Bach)'),
 ('violino','avancado',1,'Posições e expressão','Análise e estilo','3ª posição, vibrato','Meditação de Thaïs'),
 ('teclado','basico',1,'Base do teclado','Notas e figuras','Melodia na direita, acorde na esquerda','Ode à Alegria'),
 ('teclado','intermediario',1,'Acompanhamento','Cifras e inversões','Ritmos automáticos, arpejos','Canções populares'),
 ('teclado','avancado',1,'Arranjo','Tétrades','Improviso, timbres e performance','Autumn Leaves'),
 ('ukulele','basico',1,'Base do ukulele','Cordas e cifras','C, Am, F, G e batida simples','Somewhere Over the Rainbow'),
 ('ukulele','intermediario',1,'Ritmos e dedilhado','Campo harmônico','Abafado, dedilhados, pestana','Canções populares'),
 ('ukulele','avancado',1,'Solo e arranjo','Escalas e acordes com sétima','Chord melody','Arranjos solo')
) v(s,n,o,t,te,pr,re) join instrumentos i on i.slug = v.s on conflict do nothing;

-- Plano infantil para cada instrumento e nível (blocos curtos e lúdicos)
insert into ementas_pedagogicas (instrumento_id, nivel, faixa_etaria, ordem, titulo_modulo, conteudo_teorico, conteudo_pratico, repertorio_sugerido)
select i.id, v.n::nivel_aluno, 'infantil', 1, v.t, v.te, v.pr, v.re from instrumentos i cross join (values
 ('basico','Descobrindo os sons','Grave/agudo e forte/fraco com cores e histórias','Blocos de 5 a 10 min: jogo de eco, postura brincando, padrões de 2 notas','Trechos de cantigas: Dó Ré Mi Fá'),
 ('intermediario','Brincando de tocar','Figuras rítmicas com palmas e cartões','Blocos de 10 min: desafios curtos, pequenas sequências, tocar junto','Cantigas curtas: Marcha Soldado'),
 ('avancado','Pequeno músico','Leitura simples e frases musicais','Blocos de 10 a 15 min: peça completa, criação e mini apresentação','Peças curtas escolhidas com a criança')
) v(n,t,te,pr,re) on conflict do nothing;

-- Primeiro professor: cadastre o usuário, troque o e-mail e execute:
-- update perfis set papel = 'admin_professor' where email = 'SEU_EMAIL';
