import { type ComponentType } from "react";

import { type ScreenId } from "../shell/catalogue.ts";
import { Screen as Cekarna } from "./cekarna/index.tsx";
import { Screen as Objednavani } from "./objednavani/index.tsx";
import { Screen as Kartoteka } from "./kartoteka/index.tsx";
import { Screen as Hospitalizace } from "./hospitalizace/index.tsx";
import { Screen as Radioterapie } from "./radioterapie/index.tsx";
import { Screen as KartaRadioterapie } from "./karta-radioterapie/index.tsx";
import { Screen as ZadankaRt } from "./zadanka-rt/index.tsx";
import { Screen as Konfigurace } from "./konfigurace/index.tsx";
import { Screen as Seznamy } from "./seznamy/index.tsx";
import { Screen as Prehledy } from "./prehledy/index.tsx";
import { Screen as KompletniDokumentace } from "./kompletni-dokumentace/index.tsx";
import { Screen as NovaUdalostAmbulance } from "./nova-udalost-ambulance/index.tsx";
import { Screen as LaboratorniVysledky } from "./laboratorni-vysledky/index.tsx";
import { Screen as Anamneza } from "./anamneza/index.tsx";
import { Screen as Chemoterapie } from "./chemoterapie/index.tsx";
import { Screen as ChemoPlan } from "./chemo-plan/index.tsx";
import { Screen as Identifikace } from "./identifikace/index.tsx";
import { Screen as ListOProhlidceZemreleho } from "./list-o-prohlidce-zemreleho/index.tsx";
import { Screen as MedikacniKarta } from "./medikacni-karta/index.tsx";
import { Screen as Novoropis } from "./novoropis/index.tsx";
import { Screen as Objednavky } from "./objednavky/index.tsx";
import { Screen as Odbery } from "./odbery/index.tsx";
import { Screen as Operace } from "./operace/index.tsx";
import { Screen as OsetrovatelskaDokumentace } from "./osetrovatelska-dokumentace/index.tsx";
import { Screen as Podani } from "./podani/index.tsx";

/** Screen id → component. Every screen folder exports `Screen`; already wired for all ids. */
export const screenComponents = {
  cekarna: Cekarna,
  objednavani: Objednavani,
  kartoteka: Kartoteka,
  hospitalizace: Hospitalizace,
  radioterapie: Radioterapie,
  "karta-radioterapie": KartaRadioterapie,
  "zadanka-rt": ZadankaRt,
  konfigurace: Konfigurace,
  seznamy: Seznamy,
  prehledy: Prehledy,
  "kompletni-dokumentace": KompletniDokumentace,
  "nova-udalost-ambulance": NovaUdalostAmbulance,
  "laboratorni-vysledky": LaboratorniVysledky,
  anamneza: Anamneza,
  chemoterapie: Chemoterapie,
  "chemo-plan": ChemoPlan,
  identifikace: Identifikace,
  "list-o-prohlidce-zemreleho": ListOProhlidceZemreleho,
  "medikacni-karta": MedikacniKarta,
  novoropis: Novoropis,
  objednavky: Objednavky,
  odbery: Odbery,
  operace: Operace,
  "osetrovatelska-dokumentace": OsetrovatelskaDokumentace,
  podani: Podani,
} satisfies Record<ScreenId, ComponentType>;
