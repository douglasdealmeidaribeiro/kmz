# PosteScan

Aplicação web estática para ler arquivos KML ou KMZ e resumir pontos de postes
por pasta.

## O que a aplicação conta

- Cada elemento `Point` do KML representa um poste.
- Pastas ou itens com termos como `existente` e `atual` são classificados como
  postes existentes.
- Pastas ou itens com termos como `novo`, `projetado` e `instalar` são
  classificados como novos postes.
- Pontos sem esses termos aparecem como `Não classificados` e continuam
  incluídos no total geral.
- A tabela mostra cada pasta da hierarquia; a contagem de uma pasta-pai inclui
  os postes contidos em suas subpastas.

## Executar localmente

Na pasta do projeto, execute:

```powershell
python -m http.server 8000
```

Depois abra <http://localhost:8000>.

## Publicar

Os arquivos podem ser publicados diretamente no GitHub Pages. Todo o
processamento ocorre no navegador; nenhum KML/KMZ é enviado para um servidor.

O leitor de KMZ usa a biblioteca JSZip carregada pelo CDN jsDelivr.
