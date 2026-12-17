#!/usr/bin/env node
// Gera deploy/vocabulario-escuta-ptbr.txt: o vocabulário personalizado do Amazon Transcribe (pt-BR) da
// escuta do porteiro. Bancada de voz de 17/12 (40 cenários, Polly → μ-law → Transcribe): os erros que
// sobram são sobrenomes ("Zanetti" → "Zanete", "Krüger" → "Cruger", "Cavalcanti" → "Cavalcante") e
// prenomes de grafia variável. O vocabulário só aumenta a chance de a palavra sair escrita assim.
//
// Formato de tabela (docs.aws.amazon.com/transcribe/latest/dg/custom-vocabulary-create-table.html):
// cabeçalho Phrase, SoundsLike, IPA, DisplayAs separados por TAB; SoundsLike e IPA não têm mais suporte e
// ficam vazios; DisplayAs vazio = sai como a Phrase. Limites: 50 KB, frase até 256 caracteres, só o
// conjunto de caracteres do português (a-z, A-Z, ' - . e ÀÁÂÃÄÇÈÉÊËÍÑÓÔÕÖÚÜ minúsculas e maiúsculas, NFC).
//
// Fora de propósito: sobrenomes curtos ou perto de palavras do dia a dia na portaria ("Vale", "Luz", "Sá",
// "Terra", "Lago", "Jardim", "Hora", "Ruas", "Prestes"...) — o vocabulário puxaria a fala comum para o nome.
//
//   node deploy/gerar-vocabulario-escuta.mjs        (regrava o .txt; o teste confere que está em dia)
//   bash deploy/criar-vocabulario-escuta.sh         (no CloudShell: cria/atualiza na AWS)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LIMITE_BYTES = 50 * 1024;
export const LIMITE_FRASE = 256;
const CABECALHO = 'Phrase\tSoundsLike\tIPA\tDisplayAs';
const LETRAS = 'A-Za-zÀÁÂÃÄÇÈÉÊËÍÑÓÔÕÖÚÜàáâãäçèéêëíñóôõöúü';
const PALAVRA = new RegExp(`^[${LETRAS}']+$`);

const lista = (s) => s.split(/\s+/).filter(Boolean);

/** ~300 sobrenomes mais comuns no Brasil (grafia mais usada, com acento; variantes frequentes juntas). */
export const SOBRENOMES_BRASIL = lista(`
Silva Santos Oliveira Souza Sousa Rodrigues Ferreira Alves Pereira Lima Gomes Costa Ribeiro Martins Carvalho
Almeida Lopes Soares Fernandes Vieira Barbosa Rocha Dias Nascimento Andrade Moreira Nunes Marques Machado
Mendes Freitas Cardoso Ramos Gonçalves Santana Teixeira Araújo Cavalcanti Cavalcante Pinto Correia Corrêa
Moura Monteiro Campos Batista Barros Reis Castro Pires Rezende Resende Melo Mello Cunha Farias Medeiros
Azevedo Bezerra Brito Fonseca Guimarães Nogueira Pinheiro Coelho Siqueira Sales Salles Tavares Sampaio
Vasconcelos Xavier Macedo Miranda Borges Queiroz Lacerda Leite Leal Brandão Bastos Bueno Cruz Duarte Morais
Moraes Peixoto Prado Toledo Valente Vargas Viana Vianna Aguiar Amaral Assis Abreu Antunes Arruda Bittencourt
Braga Caldeira Camargo Coutinho Damasceno Dantas Diniz Domingues Esteves Faria Figueiredo Franco Galvão
Godoy Henriques Jesus Lins Lobo Magalhães Maia Matos Mattos Meireles Meirelles Montenegro Mota Motta Neves
Novaes Novais Pacheco Paiva Pedrosa Porto Rangel Rios Saraiva Seixas Serra Simões Torres Trindade
Valadares Veloso Coimbra Conceição Cordeiro Couto Furtado Gouveia Guerra Holanda Lemos Louzada Lustosa
Mariano Matias Mesquita Muniz Neto Filho Júnior Sobrinho Nobre Quadros Queiroga Rabelo Ramalho Rosa Sobral
Sena Silveira Tomaz Thomaz Uchôa Vaz Vidal Vilela Villela Albuquerque Alencar Alvarenga Amorim Aragão Ávila
Barreto Bandeira Bento Bernardes Bonfim Botelho Brum Cabral Câmara Canuto Cardozo Carneiro Castilho
Chagas Chaves Cintra Cerqueira Dornelles Drummond Escobar Falcão Feitosa Fagundes Félix Fontes Frota Gaspar
Goulart Gusmão Jordão Lessa Lisboa Loureiro Lucena Medina Moreno Nóbrega Ornelas Paes Pais Paixão Palhares
Paranhos Patrício Pimenta Pimentel Portela Prates Quintela Rêgo Ribas Rolim Romão Sabino Salgado Santiago
Seabra Tenório Toscano Valença Varela Veiga Ventura Vilaça Wanderley Accioly Pessoa Sobreira Arraes
Leão Maranhão Aires Ayres Acioli Bragança Brandt Brasil Calheiros Campelo Carrara Carmo Cerveira Cotrim
Custódio Delgado Dutra Evangelista Freire Frias Garcia Gomide Guedes Jacinto Jucá
Ledo Linhares Loiola Loyola Lourenço Luna Magno Malheiros Marinho Marçal Mascarenhas Menezes Meneses
Mendonça Moniz Mourão Nantes Ottoni Pádua Peres Perez Pontes Proença Quaresma Queirós
Rebouças Sabóia Serpa Sodré Tabosa Telles Teles Tinoco Valadão Vasques Vasconcellos
Viegas Vilar
`);

/** ~150 sobrenomes italianos e alemães comuns em SP e no Sul (com as variantes sem trema dos cartórios). */
export const SOBRENOMES_IMIGRACAO = lista(`
Zanetti Moretti Bianchi Rossi Rinaldi Bertolini Fontana Russo Ferrari Esposito Romano Colombo Ricci Marino
Greco Bruno Gallo Conti Mancini Giordano Rizzo Lombardi Barbieri Santoro Mariani Caruso Ferrara Galli
Martini Leone Longo Gentile Martinelli Vitale Lombardo Coppola Marchetti Parisi Ferraro Ferri Fabbri Bianco
Marini Grasso Valentini Messina Gatti Pellegrini Palumbo Farina Rizzi Monti Cattaneo Morelli Amato Silvestri
Mazza Testa Grassi Pellegrino Carbone Giuliani Benedetti Barone Rossetti Caputo Montanari Palmieri Bernardi
Fiore Ferretti Bellini Basile Donati Battaglia Sartori Neri Milani Pagano Orlando Negri Zanini Zanella
Tedesco Piccolo Trevisan Pavan Zambon Zampieri Lunardi Bassani Pegoraro Favaro Dalmolin Righetti Bergamini
Vicentini Zanatta Zanotto Zancanaro Perin Toniolo Tosi Bonetti Bonini Scarpa Spinelli Sacchi Pasquali
Lazzari Gasparini Giacomini Meneghetti Molinari Nicoletti Orsini Poletti Romagnoli Rossini Simonetti
Venturini Magnani Manzoni Lorenzetti Brambilla Castellani Cecchini Facchini Falcone Franzoni Mazzola Morandi
Moro Paganini Piccoli Bortolotti Bortolini Bertoni Guidotti Malfatti Righi Tozzi Zago Zanon Bassi
Battistella Dallagnol Pizzolato Rigoni Menegatti Pagliuca
Krüger Kruger Krueger Schmidt Schneider Becker Hoffmann Weber Zimmermann Schultz Schulz Müller Muller Mueller
Fischer Meyer Meier Wagner Koch Richter Klein Wolf Schröder Schroeder Neumann Schwarz Braun Hartmann Lange
Werner Krause Lehmann Köhler Kohler Herrmann König Walter Mayer Huber Kaiser Fuchs Peters Lang Scholz
Möller Weiss Jung Hahn Schubert Vogel Friedrich Keller Günther Frank Berger Winkler Roth Beck Lorenz
Baumann Franke Albrecht Schuster Ludwig Böhm Kraus Schumacher Krämer Kramer Vogt Stein Jäger Sommer Gross
Seidel Heinrich Haas Schreiber Graf Schulte Dietrich Ziegler Kuhn Pohl Engel Busch Bergmann Voigt Sauer
Wolff Pfeiffer Schäfer Schaefer Bauer Hering Schmitt Schmitz Kunz Heck Stumpf
`);

/** Prenomes de grafia variável ou que o Transcribe escreve errado (as variantes comuns vão juntas). */
export const PRENOMES = lista(`
Sérgio Vinícius Érica Érika Thaís Taís Thayná Thainá Kauã Kauê Cauã Ruan Yuri Iuri Ygor Igor Íris Ítalo
Heitor Enzo Davi Thalita Talita Jéssica Jhonatan Jonathan Wesley Wellington Washington Wilson Willian
William Kelly Keila Kátia Cléber Kleber Cleiton Kleiton Gleice Josué Ademir Adenilson Edinaldo Edivaldo
Edvaldo Gilmar Gilvan Ivanildo Josivaldo Juscelino Lindomar Rosimeire Rosemeire Rosângela Rosilene Sueli
Suely Zuleica Zenaide Lucimar Marinalva Valdirene Vanderlei Valdemar Waldemar Kaique Caíque Raíssa Rayssa
Maísa Nicolle Nicole Giovanna Giovana Geovana Giovanni Luiz Luís Lavínia Heloísa Eloísa Isadora Yasmin
Iasmin Ingrid Ágata Agatha Kamila Karina Jaqueline Jacqueline Michele Michelle Mirella Mirela Priscila
Priscilla Suellen Tatiane Thiago Tiago Matheus Mateus Arthur Artur Otávio Octávio Benício Breno Brenda
Lázaro Moisés Ezequiel Zacarias Joaquim Inácio Ícaro Iara Jandira Jurandir Odair Osmar Wagner Valter
Walter Wálter Rômulo Nathália Natália Raí Raul Rayane Thamires Tamires Stéfani Stephanie Hugo Ulisses
Abner Ayrton Aírton Élton Elton Hélio Nélson Gérson Émerson Edson Nilson Cleusa Neusa Creusa
`);

/** Linhas da tabela (frase única por palavra, sem diferenciar caixa) na ordem das listas. */
export function montarVocabulario() {
  const vistas = new Set();
  const linhas = [CABECALHO];
  for (const nome of [...SOBRENOMES_BRASIL, ...SOBRENOMES_IMIGRACAO, ...PRENOMES]) {
    const frase = nome.normalize('NFC');
    const chave = frase.toLowerCase();
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    linhas.push(`${frase}\t\t\t`);
  }
  return `${linhas.join('\n')}\n`;
}

/** Problemas que fariam o CreateVocabulary falhar (vazio = ok). */
export function validarVocabulario(texto) {
  const erros = [];
  if (Buffer.byteLength(texto, 'utf8') > LIMITE_BYTES) erros.push(`arquivo acima de ${LIMITE_BYTES} bytes`);
  const linhas = texto.replace(/\n$/, '').split('\n');
  if (linhas[0] !== CABECALHO) erros.push('cabeçalho diferente de Phrase<TAB>SoundsLike<TAB>IPA<TAB>DisplayAs');
  const vistas = new Set();
  linhas.slice(1).forEach((l, i) => {
    const onde = `linha ${i + 2}`;
    const c = l.split('\t');
    if (c.length !== 4) { erros.push(`${onde}: ${c.length} colunas (são 4)`); return; }
    const [frase] = c;
    if (!frase) { erros.push(`${onde}: Phrase vazia`); return; }
    if (frase !== frase.normalize('NFC')) erros.push(`${onde}: não está em NFC (acento decomposto)`);
    if (frase.length > LIMITE_FRASE) erros.push(`${onde}: frase acima de ${LIMITE_FRASE} caracteres`);
    if (/^[-.']|[-']$/.test(frase) || /--|\.\.|''/.test(frase)) erros.push(`${onde}: hífen, ponto ou apóstrofo fora de lugar`);
    else if (!frase.normalize('NFC').split('-').every((p) => PALAVRA.test(p))) erros.push(`${onde}: caractere fora do conjunto pt-BR`);
    const chave = frase.toLowerCase();
    if (vistas.has(chave)) erros.push(`${onde}: frase repetida`);
    vistas.add(chave);
  });
  return erros;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const texto = montarVocabulario();
  const erros = validarVocabulario(texto);
  if (erros.length) { console.error(erros.join('\n')); process.exit(1); }
  const destino = fileURLToPath(new URL('./vocabulario-escuta-ptbr.txt', import.meta.url));
  writeFileSync(destino, texto);
  console.log(`${texto.split('\n').length - 2} frases, ${Buffer.byteLength(texto, 'utf8')} bytes → ${destino}`);
}
