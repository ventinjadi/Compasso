# Sequência

App de rotinas: mostra a rotina do dia em blocos (Acordar, Ir pro trabalho, Almoço, Noitinha…), na ordem e nos dias da checklist diária do Todoist, e se abastece dos apps **Ritual**, **Cuidado** e **Ninho**.

- **Hoje**: blocos do dia com horário, progresso e o bloco de agora em destaque. Itens vinculados mostram o produto ou cuidado de origem; o que só existe nos outros apps aparece em "Também hoje, dos seus apps".
- **Marcar aqui marca lá**: ao concluir um item vinculado, a marcação vai também para o Ritual, o Cuidado ou o Ninho. O que você marcar nesses apps aparece concluído aqui.
- **Rotina**: editar blocos e itens (nome, dias, ordem, subitens e vínculos). Para atualizar a partir do Todoist, exporte o subprojeto como CSV e importe no bloco.
- **Apps**: escolher em que bloco entra cada parte do Ritual, do Cuidado e do Ninho.
- **Histórico**: quanto da rotina foi feito nos últimos 21 dias.

## Técnica

HTML, CSS e JS puros, sem build. Login e dados no Supabase (projeto compartilhado dos apps), tabela `compasso_state` com RLS por usuário. Lê e escreve em `ritual_state`, `cuidado_records` e `ninho_state` com controle de concorrência. PWA instalável, publicado no GitHub Pages pela branch `main`.

Para o login com Google, a URL `https://ventinjadi.github.io/Sequencia/` precisa estar em Supabase → Authentication → URL Configuration → Redirect URLs.

Nenhum dado pessoal fica neste repositório: a rotina mora só na conta, no Supabase.
