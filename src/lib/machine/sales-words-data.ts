// The words the Sales > Messages screen shows, compiled in because the Worker has no fs. Regenerate by hand when a funnel version or an
// opener file is added: sales-words.test.ts fails when this list and departments/sales/ differ.

import funnel_hogwarts from "../../../departments/sales/funnel/hogwarts/v2.json";
import funnel_mkan from "../../../departments/sales/funnel/mkan/v1.json";
import funnel_kun from "../../../departments/sales/funnel/kun/v1.json";
import funnel_databayt from "../../../departments/sales/funnel/databayt/v1.json";
import opener_databayt_contracts from "../../../departments/sales/openers/databayt/contracts.json";
import opener_databayt_marketers from "../../../departments/sales/openers/databayt/marketers.json";
import opener_databayt_partners from "../../../departments/sales/openers/databayt/partners.json";
import opener_databayt_press from "../../../departments/sales/openers/databayt/press.json";
import opener_databayt_talent from "../../../departments/sales/openers/databayt/talent.json";
import opener_databayt_tenders from "../../../departments/sales/openers/databayt/tenders.json";
import opener_hogwarts_charities from "../../../departments/sales/openers/hogwarts/charities.json";
import opener_hogwarts_groups from "../../../departments/sales/openers/hogwarts/groups.json";
import opener_hogwarts_institutes from "../../../departments/sales/openers/hogwarts/institutes.json";
import opener_hogwarts_marketers from "../../../departments/sales/openers/hogwarts/marketers.json";
import opener_hogwarts_ministries from "../../../departments/sales/openers/hogwarts/ministries.json";
import opener_hogwarts_nurseries from "../../../departments/sales/openers/hogwarts/nurseries.json";
import opener_hogwarts_partners from "../../../departments/sales/openers/hogwarts/partners.json";
import opener_hogwarts_press from "../../../departments/sales/openers/hogwarts/press.json";
import opener_hogwarts_universities from "../../../departments/sales/openers/hogwarts/universities.json";
import opener_kun_developers from "../../../departments/sales/openers/kun/developers.json";
import opener_kun_funding from "../../../departments/sales/openers/kun/funding.json";
import opener_kun_marketers from "../../../departments/sales/openers/kun/marketers.json";
import opener_kun_partners from "../../../departments/sales/openers/kun/partners.json";
import opener_kun_press from "../../../departments/sales/openers/kun/press.json";
import opener_kun_sponsors from "../../../departments/sales/openers/kun/sponsors.json";
import opener_kun_studios from "../../../departments/sales/openers/kun/studios.json";
import opener_kun_teams from "../../../departments/sales/openers/kun/teams.json";
import opener_kun_universities from "../../../departments/sales/openers/kun/universities.json";
import opener_mkan_developers from "../../../departments/sales/openers/mkan/developers.json";
import opener_mkan_employers from "../../../departments/sales/openers/mkan/employers.json";
import opener_mkan_funding from "../../../departments/sales/openers/mkan/funding.json";
import opener_mkan_hotels from "../../../departments/sales/openers/mkan/hotels.json";
import opener_mkan_marketers from "../../../departments/sales/openers/mkan/marketers.json";
import opener_mkan_partners from "../../../departments/sales/openers/mkan/partners.json";
import opener_mkan_press from "../../../departments/sales/openers/mkan/press.json";
import opener_mkan_sponsors from "../../../departments/sales/openers/mkan/sponsors.json";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The newest funnel file of each brand (hogwarts v2, the rest v1). */
export const FUNNELS: Record<string, any> = {hogwarts: funnel_hogwarts, mkan: funnel_mkan, kun: funnel_kun, databayt: funnel_databayt};
/** Every opener file, by brand and lane. */
export const OPENER_FILES: Record<string, Record<string, any>> = {
  hogwarts: { charities: opener_hogwarts_charities, groups: opener_hogwarts_groups, institutes: opener_hogwarts_institutes, marketers: opener_hogwarts_marketers, ministries: opener_hogwarts_ministries, nurseries: opener_hogwarts_nurseries, partners: opener_hogwarts_partners, press: opener_hogwarts_press, universities: opener_hogwarts_universities },
  mkan: { developers: opener_mkan_developers, employers: opener_mkan_employers, funding: opener_mkan_funding, hotels: opener_mkan_hotels, marketers: opener_mkan_marketers, partners: opener_mkan_partners, press: opener_mkan_press, sponsors: opener_mkan_sponsors },
  kun: { developers: opener_kun_developers, funding: opener_kun_funding, marketers: opener_kun_marketers, partners: opener_kun_partners, press: opener_kun_press, sponsors: opener_kun_sponsors, studios: opener_kun_studios, teams: opener_kun_teams, universities: opener_kun_universities },
  databayt: { contracts: opener_databayt_contracts, marketers: opener_databayt_marketers, partners: opener_databayt_partners, press: opener_databayt_press, talent: opener_databayt_talent, tenders: opener_databayt_tenders },
};
