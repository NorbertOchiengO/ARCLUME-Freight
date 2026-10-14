import { Boxes, ClipboardList, PackageCheck, Truck, Warehouse } from 'lucide-react'

// Maps the string keys used in data files to Lucide components,
// so data files stay free of React imports.
export const iconMap = {
  truck: Truck,
  package: PackageCheck,
  warehouse: Warehouse,
  boxes: Boxes,
  clipboard: ClipboardList,
}
